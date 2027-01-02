import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { FakeClock } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, RecoveryManager } from '@agent-idea/runtime';
import { executeLiveToolCall, type LiveToolRunnerContext } from '../../apps/backend/src/live-tool-runner.js';

const cleanup: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) close();
});

function fixture() {
  const data = mkdtempSync(join(tmpdir(), 'protected-study-'));
  const root = join(data, 'workspace');
  mkdirSync(root);
  const db = new SqliteStore(join(data, 'state.db'));
  cleanup.push(() => { db.close(); rmSync(data, { recursive: true, force: true }); });
  const clock = new FakeClock(1_700_000_000_000);
  const registry = new CapabilityRegistry();
  const projectId = 'study';
  const recover = (epoch: string) => RecoveryManager.recover(projectId, epoch, clock, db,
    new PersistenceWorker(db, clock), new FakeEffectAdapter(), {
      applicationMaxTokens: 100_000, projectMaxTokens: 80_000, workGroupMaxTokens: 40_000,
      executionMaxTokens: 30_000, controlReservedTokens: 10_000,
    });
  const ctx: LiveToolRunnerContext = {
    projectId, runtime: recover('first'), clock, registry, skillManager: new SkillManager(registry),
    workspaceRoot: root, role: 'executor', sessionId: 'slot', effectiveMode: 'RESTRICTED',
  };
  const research = { assignmentCurrent: () => true, researchDocuments: new Map<string, string>() };
  const call = (name: string, args: object, extra: Partial<LiveToolRunnerContext> = {}) =>
    executeLiveToolCall({ ...ctx, ...extra }, { name, callId: name, parsedArguments: args, argumentsJson: JSON.stringify(args) });
  const write = (path: string, content: string, extra?: Partial<LiveToolRunnerContext>) =>
    call('workspace.write', { path, content }, extra);
  const patch = (body: string, extra?: Partial<LiveToolRunnerContext>) => call('builtin.apply_patch', { patch: body }, extra);
  return { root, ctx, research, call, write, patch, reopen: () => { ctx.runtime = recover('second'); } };
}

describe('Authored research in later implementation assignments', () => {
  it('persists a denial across recovery without reviving an old grant or claiming user files', async () => {
    const { root, ctx, research, write, reopen } = fixture();
    const path = 'paper/notes.md';
    writeFileSync(join(root, 'user.md'), 'user text');
    expect((await write('user.md', 'replacement', research)).ok).toBe(false);
    expect(readFileSync(join(root, 'user.md'), 'utf8')).toBe('user text');
    const first = write(path, 'draft', research);
    expect((await write(path, 'guide')).output).toContain('RESEARCH_DOCUMENT_PROTECTED');
    expect((await first).ok).toBe(true);
    expect((await write(path, 'study', research)).ok).toBe(true);
    expect((await write(path, 'lost', { ...research, assignmentCurrent: () => false })).ok).toBe(false);
    expect((await write('guide.md', 'original')).ok).toBe(true);
    reopen();
    expect(ctx.runtime.getState().researchDocumentPaths).toEqual([path]);
    expect((await write(path, 'guide', { researchDocuments: new Map(), assignmentCurrent: () => true })).ok).toBe(false);
    expect((await write('paper/../paper/notes.md', 'guide')).output).toContain('new path');
    expect((await write('guide.md', 'updated')).ok).toBe(true);
    expect(readFileSync(join(root, path), 'utf8')).toBe('study');
  });

  it('blocks both patch formats, deletes, aliases and partial edits before the protected target', async () => {
    const { root, research, write, patch } = fixture();
    const path = 'study.html';
    expect((await write(path, 'paper', research)).ok).toBe(true);
    linkSync(join(root, path), join(root, 'link.txt'));
    expect((await write('link.txt', 'overwrite')).ok).toBe(false);
    if (process.platform !== 'win32') {
      symlinkSync(path, join(root, 'alias'));
      expect((await write('alias', 'overwrite')).ok).toBe(false);
    }
    const patches = [
      '*** Add File: guide.md\n+guide\n*** Delete File: study.html',
      '*** Add File: study.html\n+guide',
      '*** Update File: ./study.html\n@@\n-paper\n+guide',
      '--- a/study.html\n+++ /dev/null\n@@\n-paper',
      '--- /dev/null\n+++ b/study.html\n@@\n+guide',
      '--- a/link.txt\n+++ b/study.html\n@@\n-paper\n+guide',
      '--- a/link.txt\n+++ b/link.txt\n@@\n-paper\n+guide',
    ];
    for (const body of patches) expect((await patch(body)).output).toContain('RESEARCH_DOCUMENT_PROTECTED');
    expect(existsSync(join(root, 'guide.md'))).toBe(false);
    expect(readFileSync(join(root, path), 'utf8')).toBe('paper');
    expect((await patch('*** Add File: code.ts\n+ok', research)).ok).toBe(false);
    expect((await patch('*** Add File: code.ts\n+ok\n*** Add File: guide.md\n+guide')).ok).toBe(true);
    expect((await patch('--- a/guide.md\n+++ b/guide.md\n@@\n-guide\n+updated')).ok).toBe(true);
    expect(readFileSync(join(root, 'guide.md'), 'utf8')).toBe('updated');
  });

  it('guards a created file during a failed acknowledgement and permits the original owner to retry', async () => {
    const { ctx, research, write, reopen } = fixture();
    vi.spyOn(ctx.runtime, 'commitDurableMutation').mockResolvedValueOnce({ committed: false });
    expect((await write('study.md', 'draft', research)).output).toContain('RESEARCH_RECEIPT_FAILED');
    expect((await write('study.md', 'replacement')).ok).toBe(false);
    expect((await write('study.md', 'draft', research)).ok).toBe(true);
    reopen();
    expect((await write('study.md', 'replacement')).ok).toBe(false);
  });

  it('allows a normal handoff but denies a runtime document linked to a study', async () => {
    const { root, research, write, call } = fixture();
    expect((await write('study.md', 'research findings', research)).ok).toBe(true);
    const docRef = '.agent-idea/docs/handoffs/first.md';
    const content = 'Review the findings in study.md and note the limitations.';
    expect((await call('documents.write', { docRef, content }, research)).ok).toBe(true);
    const alias = '.agent-idea/docs/handoffs/other.md';
    linkSync(join(root, 'study.md'), join(root, alias));
    const denied = await call('documents.write', { docRef: alias, content: 'guide' });
    expect(denied.output).toContain('RESEARCH_DOCUMENT_PROTECTED');
    expect(readFileSync(join(root, docRef), 'utf8')).toBe(content);
    expect(readFileSync(join(root, 'study.md'), 'utf8')).toBe('research findings');
  });

  it('checks legacy controller assignments across warm reuse, project boundaries and recovery', async () => {
    const { root, ctx, write, reopen } = fixture();
    for (const id of ['study', 'implementation']) {
      await ctx.runtime.commitDurableMutation(id, id, 'CHECKLIST_COMMITTED', 'controller', {
        checklist: { id, subject: id, reasonId: id, state: 'DONE', generation: 1,
          activity: id === 'study' ? 'INVESTIGATE' : 'IMPLEMENT', requiresSourceChange: id !== 'study' },
      });
      await ctx.runtime.commitDurableMutation('ms-' + id, id, 'MILESTONE_UPSERTED', 'controller', {
        milestone: { id, revision: 1, targetChecklistGenerations: { [id]: 1 }, state: 'SUCCEEDED',
          ownerCoordinatorId: 'coord', ownershipEpoch: 1, assignedSessionId: 'slot', workGroupId: 'wg', dependencyIds: [] },
      });
    }
    reopen();
    const assigned = { kind: 'STATE', title: 'Assigned Milestone study (Reuse #2)' };
    const wrote = (path: string, ok = true) => ({ kind: 'TOOL', title: 'Tool Call: workspace.write', detail: { ok, args: { path } } });
    const baseline = { projectId: ctx.projectId, role: 'executor', sessionId: 'slot' };
    ctx.researchHistory = [
      { ...baseline, events: [assigned, wrote('legacy.md'), wrote('failed.md', false),
        { kind: 'TOOL', title: 'Tool Call: documents.write', detail: { ok: true,
          args: { path: 'mentioned.md', docRef: 'handoffs/first.md', content: 'Follow up in mentioned.md' } } },
        { kind: 'STATE', title: 'Assigned Milestone implementation (Reuse #3)' }, wrote('guide.md')] },
      { ...baseline, projectId: 'other', events: [assigned, wrote('other.md')] },
      { ...baseline, sessionId: 'other', events: [assigned, wrote('wrong-slot.md')] },
      { ...baseline, role: 'reviewer', events: [assigned, wrote('review.md')] },
      { ...baseline, events: [{ ...assigned, kind: 'MESSAGE' }, wrote('message.md')] },
    ];
    for (const path of ['legacy.md', 'failed.md', 'mentioned.md', 'guide.md', 'other.md', 'wrong-slot.md', 'review.md', 'message.md']) {
      writeFileSync(join(root, path), 'existing');
      expect((await write(path, 'replacement')).ok).toBe(path !== 'legacy.md');
    }
    expect(readFileSync(join(root, 'legacy.md'), 'utf8')).toBe('existing');
  });
});
