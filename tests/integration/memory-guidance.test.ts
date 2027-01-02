import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryEntry, MemoryStore } from '@agent-idea/memory';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

const projectId = 'explicit-guidance';
const add = { type: 'MEMORY_ADD_GUIDANCE', id: 'ui', projectId, kind: 'norm', content: '  Keep examples short.  ' };
const remove = (memoryId: string) => ({ type: 'MEMORY_REMOVE_GUIDANCE', id: 'rm', projectId, memoryId });
type Summary = { entries: MemoryEntry[]; guidanceEntries: MemoryEntry[]; totalCount: number; validityEpoch: number };
type Backend = {
  projectMemories: Map<string, { store: MemoryStore; entriesList: MemoryEntry[] }>;
  projectSessions: Map<string, Array<{ lastCompactionSummary?: object }>>;
  saveProjectMemory: () => boolean;
  credentials: { openai: string | null };
};
const dispose: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const clean of dispose.splice(0)) clean();
});

async function setup() {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
  const root = mkdtempSync(join(tmpdir(), 'memory-guidance-'));
  const targets: string[] = [];
  const updates: string[] = [];
  const start = () => new BackendIpcHandler(root, event => updates.push(event.reason));
  let handler = start();
  dispose.push(() => {
    handler.shutdown();
    for (const dir of [root, ...targets]) rmSync(dir, { recursive: true, force: true });
  });
  const send = (request: object) => handler.handle(request);
  const open = async (id: string) => {
    const targetDir = mkdtempSync(join(tmpdir(), 'guidance-source-'));
    targets.push(targetDir);
    expect(await send({ type: 'PROJECT_OPEN_FOLDER', id: 'open', projectId: id, name: id, targetDir })).toMatchObject({ ok: true });
  };
  const restart = async () => {
    handler.shutdown();
    handler = start();
    expect(await send({ type: 'PROJECT_REOPEN', id: 'reopen', projectId })).toMatchObject({ ok: true });
  };
  const snapshot = async () => (await send({ type: 'STATUS_SNAPSHOT', id: 'status', projectId })).data as { memorySummary: Summary };
  await open(projectId);
  return { send, open, snapshot, restart, updates, root, backend: handler as unknown as Backend };
}

describe('Explicit project memory guidance (D-4.70)', () => {
  it('keeps only user-supplied entries local to the project and preserves role filters and deletions on restart', async () => {
    const { send, open, snapshot, restart, backend, updates, root } = await setup();
    expect((await snapshot()).memorySummary.guidanceEntries).toEqual([]);
    const created = await send(add);
    expect(created.ok).toBe(true);
    const first = (created.data as Summary).guidanceEntries[0]!;
    expect(first).toMatchObject({ content: 'Keep examples short.', kind: 'norm', evidenceKind: 'reported', retentionClass: 'user-guidance' });
    const second = await send({ ...add, kind: 'preference', content: '검토 의견은 한국어로 작성' });
    expect((second.data as Summary).guidanceEntries.map(e => e.kind)).toEqual(['preference', 'norm']);
    expect(updates.filter(r => r === 'MEMORY_UPDATED')).toHaveLength(2);
    const { store } = backend.projectMemories.get(projectId)!;
    for (const role of ['conversation', 'coordinator', 'executor', 'reviewer', 'reporter']) {
      const matches = store.search(role + '-' + projectId, 'examples', Date.now());
      expect(matches.map(e => e.id)).toEqual(['reviewer', 'reporter'].includes(role) ? [] : [first.id]);
    }
    await open('other');
    expect(await send({ ...remove(first.id), projectId: 'other' })).toMatchObject({ ok: false, error: 'MEMORY_GUIDANCE_NOT_FOUND' });
    await restart();
    const before = (await snapshot()).memorySummary;
    expect(before.guidanceEntries).toHaveLength(2);
    expect(await send({ type: 'CONTROL_STOP', id: 'stop', projectId })).toMatchObject({ ok: true });
    expect(await send(add)).toMatchObject({ ok: false, error: 'PROJECT_STOPPED_RESUME_REQUIRED' });
    const removed = (await send(remove(first.id))).data as Summary;
    expect(removed.validityEpoch).toBeGreaterThan(before.validityEpoch);
    expect(removed.guidanceEntries).toHaveLength(1);
    expect(await send(remove(first.id))).toMatchObject({ ok: false, error: 'MEMORY_GUIDANCE_NOT_FOUND' });
    await restart();
    expect(JSON.stringify((await snapshot()).memorySummary)).not.toContain(first.content);
    expect(readFileSync(join(root, 'memory', projectId + '.json'), 'utf8')).not.toContain(first.content);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('rejects unsafe, malformed and unscoped requests without leaking input or mutating the store', async () => {
    const { send, snapshot, backend, updates } = await setup();
    backend.credentials.openai = 'private-test-value';
    try {
      for (const patch of [{ content: ' ' }, { kind: 'project' }, { sourceRefs: ['forged'] }, { projectId: '../other' },
        { content: 'x'.repeat(281) }, { content: 'first\nsecond' }, { content: 'a\u202eb' }, { content: 'Bearer dummy_fixture_example' },
        { content: 'Use private-test-value' }, { content: 'password=dummy_fixture' }, { content: 'sk-ant-fake' }]) {
        expect(await send({ ...add, ...patch })).toEqual({ id: 'ui', ok: false, error: 'MEMORY_GUIDANCE_INVALID' });
      }
    } finally { backend.credentials.openai = null; }
    expect(await send({ ...add, projectId: 'missing' })).toMatchObject({ ok: false, error: 'PROJECT_RUNTIME_NOT_LOADED' });
    expect(updates).not.toContain('MEMORY_UPDATED');
    expect((await snapshot()).memorySummary.totalCount).toBe(0);
    expect(await send({ ...add, content: 'x'.repeat(280) })).toMatchObject({ ok: true });
  });

  it('rolls back the patch when persistence fails and leaves no false update', async () => {
    const { send, snapshot, backend, updates } = await setup();
    const first = ((await send(add)).data as Summary).guidanceEntries[0]!;
    const before = (await snapshot()).memorySummary;
    vi.spyOn(backend, 'saveProjectMemory').mockReturnValue(false);
    expect(await send(remove(first.id))).toMatchObject({ ok: false, error: 'MEMORY_GUIDANCE_SAVE_FAILED' });
    expect(await send({ ...add, kind: 'preference' })).toMatchObject({ ok: false, error: 'MEMORY_GUIDANCE_SAVE_FAILED' });
    expect((await snapshot()).memorySummary).toEqual(before);
    expect(updates.filter(r => r === 'MEMORY_UPDATED')).toHaveLength(1);
  });

  it('shows guidance outside the latest 200 and excludes stale and transitively forgotten rows', async () => {
    const { send, snapshot, backend } = await setup();
    const first = ((await send(add)).data as Summary).guidanceEntries[0]!;
    const { store, entriesList } = backend.projectMemories.get(projectId)!;
    const agentId = 'conversation-' + projectId;
    const lessons: MemoryEntry[] = Array.from({ length: 201 }, (_, i) => ({
      ...store.show(first.id)!, id: 'lesson-' + i, kind: 'project', retentionClass: 'session-lesson',
      content: 'Project fact ' + i, sourceRefs: [], derivedFromRefs: i === 200 ? [first.id] : [],
    }));
    expect(store.applyPatch({
      id: 'seed', agentId, baseHead: store.getHead(agentId), contextEpoch: 1, generationVector: {}, observedThrough: 'seed',
      operations: lessons.map(entry => ({ op: 'ADD', targetIds: [entry.id], sourceRefs: [], entry })),
    }).committed).toBe(true);
    entriesList.push(...lessons);
    const before = (await snapshot()).memorySummary;
    expect(before.entries).toHaveLength(200);
    expect(before.entries.some(e => e.id === first.id)).toBe(false);
    expect(before.guidanceEntries[0]?.id).toBe(first.id);
    expect(await send(remove('lesson-1'))).toMatchObject({ ok: false, error: 'MEMORY_GUIDANCE_NOT_FOUND' });
    const session = backend.projectSessions.get(projectId)![0]!;
    session.lastCompactionSummary = { recalledMemoryIds: [first.id, 'lesson-1'], recalledMemoryHighlights: [first.content, 'Project fact 1'] };
    expect(await send(remove(first.id))).toMatchObject({ ok: true });
    expect(store.isTombstoned('lesson-200')).toBe(true);
    expect(session.lastCompactionSummary).toMatchObject({ recalledMemoryIds: ['lesson-1'], recalledMemoryHighlights: ['Project fact 1'] });
    // Simulate a stale cached row arriving after removal.
    backend.projectMemories.get(projectId)!.entriesList.push(lessons[200]!);
    const after = (await snapshot()).memorySummary;
    expect(after.totalCount).toBe(200);
    expect(after.guidanceEntries).toEqual([]);
    expect(after.entries.some(e => e.id === 'lesson-200')).toBe(false);
  });

  it('bounds the guidance slice and sorts active entries ahead of newer historical entries', async () => {
    const { send, snapshot, backend } = await setup();
    const first = ((await send(add)).data as Summary).guidanceEntries[0]!;
    const { entriesList } = backend.projectMemories.get(projectId)!;
    const original = entriesList[0]!;
    for (let i = 1; i <= 50; i++) entriesList.push({
      ...original, id: 'display-' + i, createdAt: first.createdAt + i, validity: i === 50 ? 'historical' : 'active',
    });
    const list = (await snapshot()).memorySummary.guidanceEntries;
    expect(list).toHaveLength(50);
    expect(list[0]?.id).toBe('display-49');
    expect(list.at(-1)?.id).toBe(first.id);
  });
});
