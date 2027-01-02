import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANTHROPIC_FALLBACK_MODELS, AnthropicMessagesProvider, OpenAIResponsesProvider, getCanonicalToolProfile,
  type ModelTurnRequest, type ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { checklistCue } from '../../apps/backend/src/task-recall.js';
import { assignedCall, assignmentRejection, handoffPath, type ExecutorAssignment } from '../../apps/backend/src/live-evidence.js';

const projectId = 'warm-slot';
const milestoneId = 'ms-v3-1';
const sessionId = 'exec-warm-slot-1-run-2';
const handoffRef = handoffPath(milestoneId, sessionId, 1, 123456);
const short = handoffRef.replace('-123456-a1.md', '.md');
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.restoreAllMocks();
});

type Backend = {
  credentials: { openai: string | null; anthropic: string | null };
  appEnabledFeatures: Record<string, boolean>;
  catalogCache: typeof ANTHROPIC_FALLBACK_MODELS;
  projectSessions: Map<string, object[]>;
  runtimes: Map<string, { runtime: ProjectRuntime }>;
  runLiveProjectPipeline(id: string): Promise<void>;
  runLiveRoleSession(turn: Record<string, unknown>): Promise<{
    steps: Array<{ label: string; status: string }>;
    error?: string;
  }>;
};

async function fixture(implementation = true) {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
  const dir = mkdtempSync(join(tmpdir(), 'warm-slot-'));
  const targetDir = mkdtempSync(join(tmpdir(), 'warm-source-'));
  const h = new BackendIpcHandler(dir);
  const backend = h as unknown as Backend;
  cleanup.push(() => {
    backend.credentials.openai = null;
    backend.credentials.anthropic = null;
    h.shutdown();
    for (const path of [dir, targetDir]) rmSync(path, { force: true, recursive: true });
  });
  const open = await h.handle({ type: 'PROJECT_OPEN_FOLDER', id: 'open', projectId, name: projectId, targetDir });
  expect(open.ok).toBe(true);
  const root = (open.data as { project: { source: { managedWorkspaceRef: string } } }).project.source.managedWorkspaceRef;
  backend.credentials.openai = 'fixture-no-network';
  const assignment: ExecutorAssignment = {
    milestoneId, revision: 2, generationVector: { fx: 3 }, handoffRef, implementation, handoffWritten: false,
  };
  const run = () => backend.runLiveRoleSession({
    projectId, sessionId, role: 'executor', maxRounds: 8, assignment, requiresEdit: implementation,
    workingContext: 'Original acceptance: integrate both helpers into the game.',
    latestTurn: 'Work only on ms-v3-1.', assignmentCurrent: () => true,
    feedback: { takeForInput: vi.fn().mockReturnValueOnce(['Current user reference']).mockReturnValue([]) },
  });
  return { root, backend, assignment, run, handler: h };
}

function call(name: string, callId: string, args: object): ToolCallItem {
  return { name, callId, parsedArguments: args, argumentsJson: JSON.stringify(args) };
}
const completed = (toolCalls: ToolCallItem[], outputText = 'fixture') =>
  ({ type: 'completed' as const, responseId: 'mock', outputText, toolCalls });

describe('Task-scoped reminders (D-4.74)', () => {
  it('uses the active subjects and their user requests without stale history or internal IDs', () => {
    expect(checklistCue([{ subject: '재검증', reasonId: 'new' }], [
      { id: 'old', role: 'user', text: 'Other project' },
      { id: 'new', role: 'assistant', text: 'Generated summary' },
      { id: 'new', role: 'user', text: '분광계 보정값' },
    ])).toBe('재검증\n분광계 보정값');
  });

  it('can act on a second procedural memory while the first one is cooling down in a warm slot', async () => {
    const { root, backend, assignment, handler } = await fixture(false);
    const memory = backend as unknown as {
      recordRoleMemoryLesson(project: string, role: string, kind: string, text: string, refs: string[]): void;
    };
    const add = (text: string, role = 'executor') =>
      memory.recordRoleMemoryLesson(projectId, role, 'procedural', text, ['test-record']);
    add('분광계 보정에는 alpha.txt');
    add('광도계 측정에는 beta.txt');
    add('workspace handoff checklist unrelated.txt');
    add('분광계 광도계 private.txt', 'coordinator');
    for (const file of ['alpha.txt', 'beta.txt']) writeFileSync(join(root, file), file);
    const seen: string[][] = [];
    let round = 0;
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (turn) {
      if (round++) {
        yield completed([]);
        return;
      }
      const block = turn.input.find(item => 'role' in item && typeof item.content === 'string' &&
        item.content.startsWith('ADVISORY_COGNITIVE_SIGNALS'));
      const rows: { ref: string; content: string }[] = block && 'content' in block
        ? JSON.parse(String(block.content).split('\n')[1]!) : [];
      seen.push(rows.map(row => row.content));
      const hint = rows[0];
      yield completed(hint ? [call('workspace.read', 'read-' + seen.length, {
        path: hint.content.split(' ').pop(), memoryCitations: [hint.ref],
      })] : []);
    });
    for (const recallCue of ['분광계를 확인', '분광계와 광도계를 확인', '분광계와 광도계를 확인']) {
      round = 0;
      const result = await backend.runLiveRoleSession({ projectId, sessionId, role: 'executor', assignment,
        assignmentCurrent: () => true, latestTurn: 'Read workspace checklist and handoff', recallCue, maxRounds: 2 });
      if (seen.length <= 2) expect(result.steps).toContainEqual(expect.objectContaining({ label: 'workspace.read', status: 'done' }));
    }
    expect(seen).toEqual([['분광계 보정에는 alpha.txt'], ['광도계 측정에는 beta.txt'], []]);
    const snapshot = await handler.handle({ type: 'STATUS_SNAPSHOT', projectId, id: 'status' });
    const { recallActivity } = (snapshot.data as { memorySummary: { recallActivity: unknown[] } }).memorySummary;
    expect(recallActivity).toEqual([1, 2].map(() =>
      expect.objectContaining({ role: 'executor', status: 'cited', citedVia: 'workspace.read' })));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('Assigned executor document and checkpoint scope (D-4.30)', () => {
  it('rejects forged checklist metadata and premature receipts without expanding the notes grant', () => {
    const assignment: ExecutorAssignment = {
      milestoneId, revision: 2, generationVector: { fx: 3 }, handoffRef, implementation: true, handoffWritten: false,
    };
    for (const checklistId of ['fx', 'foreign', '', false, null]) {
      const write = call('documents.write', 'forged', { docRef: handoffRef, content: 'bad', checklistId });
      expect(assignedCall(write, assignment)).toBeUndefined();
      expect(JSON.parse(assignmentRejection(write, assignment).output)).toMatchObject({
        error: 'EXECUTOR_CHECKLIST_ID_FORBIDDEN', guidance: expect.stringContaining('checklistId'),
      });
    }
    const note = call('documents.write', 'note', { docRef: 'notes/progress.md', content: 'progress' });
    expect(assignedCall(note, assignment)).toBe(note);
    expect(assignedCall(note, { ...assignment, implementation: false })).toBeUndefined();
    expect(assignedCall(call('documents.write', 'traverse', { docRef: 'notes/../other.md', content: 'no' }), assignment)).toBeUndefined();
    for (const args of [{ summary: 'pending' }, { summary: 'pending', handoffRef }]) {
      const checkpoint = call('execution.checkpoint', 'pre', args);
      expect(assignedCall(checkpoint, assignment)).toBeUndefined();
      expect(JSON.parse(assignmentRejection(checkpoint, assignment).output).error).toBe('HANDOFF_NOT_WRITTEN');
    }
    const stale = call('execution.checkpoint', 'stale', { summary: 'wrong', handoffRef: handoffRef.replace('a1.md', 'a2.md') });
    expect(assignedCall(stale, { ...assignment, handoffWritten: true })).toBeUndefined();
    expect(JSON.parse(assignmentRejection(stale, assignment).output).error).toBe('WRONG_HANDOFF_REF');
  });

  it('keeps checklistId with the coordinator and reports the actual cause of a failed Claude batch before retry', async () => {
    const { backend, root, assignment } = await fixture();
    backend.credentials.anthropic = 'sk-ant-fixture';
    backend.catalogCache = ANTHROPIC_FALLBACK_MODELS;
    const coordinator = getCanonicalToolProfile('coordinator').tools.find(t => t.name === 'documents.write')!;
    expect(coordinator.parameters.properties).toHaveProperty('checklistId');
    const requests: ModelTurnRequest[] = [];
    vi.spyOn(AnthropicMessagesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      requests.push(structuredClone(request));
      const write = request.tools?.find(t => t.name === 'documents.write')!;
      expect(write.parameters.properties).not.toHaveProperty('checklistId');
      expect(write.parameters.additionalProperties).toBe(false);
      expect(write.description).toContain('handoffRef');
      if (requests.length === 1) {
        yield completed([
          call('documents.write', 'refused', { docRef: handoffRef, checklistId: 'fx', content: 'invalid' }),
          call('execution.checkpoint', 'premature', { handoffRef, summary: 'claimed success' }),
        ]);
      } else if (requests.length === 2) {
        expect(assignment.handoffWritten).toBe(false);
        expect(existsSync(join(root, handoffRef))).toBe(false);
        yield completed([
          call('documents.write', 'written', { docRef: handoffRef, content: 'actual HANDOFF' }),
          call('execution.checkpoint', 'receipt', { handoffRef, summary: 'saved' }),
        ]);
      } else yield completed([]);
    });
    const result = await backend.runLiveRoleSession({
      projectId, sessionId, role: 'executor', maxRounds: 3, assignment, latestTurn: 'Save the assigned HANDOFF.',
      overrideModelId: 'claude-sonnet-5-6', assignmentCurrent: () => true, requiresEdit: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.steps.map(s => s.status)).toEqual(['failed', 'failed', 'done', 'done']);
    const outputs = requests[2]!.input.flatMap(row => 'type' in row && row.type === 'function_call_output'
      ? [JSON.parse(row.output)] : []);
    expect(outputs).toMatchObject([
      { error: 'EXECUTOR_CHECKLIST_ID_FORBIDDEN', expected: handoffRef },
      { error: 'HANDOFF_NOT_WRITTEN', expected: handoffRef },
      { docRef: handoffRef },
      { checkpointed: true, handoffRef },
    ]);
    expect(assignment.handoffWritten).toBe(true);
    expect(readFileSync(join(root, handoffRef), 'utf8')).toBe('actual HANDOFF');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('Workspace receipts through compaction (D-4.33)', () => {
  const rows = (request: ModelTurnRequest) => request.input.flatMap(item =>
    'role' in item && item.role === 'user' && typeof item.content === 'string' ? [item.content] : []);
  const receipts = (request: ModelTurnRequest) => rows(request).filter(s =>
    s.startsWith('WORKSPACE_CHANGE_RECEIPT:\n')).map(s => JSON.parse(s.split('\n')[1]!));
  const highUsage = { type: 'usage' as const, inputTokens: 1_000_000, outputTokens: 10, cachedTokens: 0 };

  it('retains an applied two-file patch in feedback order through the last HANDOFF and expires it on warm reuse', async () => {
    const { backend, assignment, root } = await fixture();
    const slot = { sessionId, role: 'executor', state: 'RUNNING', events: [], contextEpoch: 1, compactionCount: 0 };
    backend.projectSessions.set(projectId, [...(backend.projectSessions.get(projectId) ?? []), slot]);
    const requests: ModelTurnRequest[] = [];
    const compactInputs: string[] = [];
    const before = 'User observed the old label before the patch.';
    const after = 'User asks which files were changed.';
    const feedback = { takeForInput: vi.fn().mockReturnValueOnce([]).mockReturnValueOnce([before])
      .mockReturnValueOnce([after]).mockReturnValue([]) };
    const batches = [
      ['scripts/pawn.gd', 'main.gd', 'obsolete.gd'].map((path, i) =>
        call('workspace.write', 'seed-' + i, { path, content: 'PRIVATE_OLD' })),
      [
        call('workspace.read', 'read', { path: 'main.gd' }),
        call('builtin.apply_patch', 'patch', { patch: [
          '*** Begin Patch', '*** Update File: scripts/pawn.gd', '@@', '-PRIVATE_OLD', '+PRIVATE_PAWN',
          '*** Update File: main.gd', '@@', '-PRIVATE_OLD', '+PRIVATE_MAIN',
          '*** Delete File: obsolete.gd', '*** End Patch',
        ].join('\n') }),
        call('workspace.write', 'no-op', { path: 'main.gd', content: 'PRIVATE_MAIN' }),
        call('builtin.apply_patch', 'failed', { patch: 'PRIVATE_INVALID' }),
        call('workspace.write', 'runtime', { path: '.agent-idea/docs/notes/session.md', content: 'PRIVATE_NOTE' }),
      ],
      [
        call('documents.write', 'handoff', { docRef: handoffRef, content: 'Saved files. Verification pending.' }),
        call('execution.checkpoint', 'receipt', { summary: 'Saved', handoffRef }),
      ],
    ];
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      if (request.instructions.includes('context compactor')) {
        compactInputs.push(JSON.stringify(request.input));
        yield completed([], JSON.stringify({ lastCompletedAction: 'No change was made.', pendingNextSteps: [] }));
        return;
      }
      requests.push(structuredClone(request));
      const batch = batches[requests.length - 1];
      if (batch) yield highUsage;
      yield completed(batch ?? [], batch ? '' : 'Summary.');
    });
    const args = { projectId, sessionId, role: 'executor', maxRounds: 3, assignmentCurrent: () => true,
      requiresEdit: true, latestTurn: 'Update the nameplate.' };
    const result = await backend.runLiveRoleSession({ ...args, assignment, feedback });
    expect(result.error).toBeUndefined();
    expect(result.steps.filter(s => s.status === 'failed').map(s => s.label)).toEqual(['builtin.apply_patch']);
    expect(slot.compactionCount).toBe(3);
    expect(requests).toHaveLength(4);
    expect(assignment.handoffWritten).toBe(true);
    expect(readFileSync(join(root, 'scripts/pawn.gd'), 'utf8')).toBe('PRIVATE_PAWN');
    expect(readFileSync(join(root, 'main.gd'), 'utf8')).toBe('PRIVATE_MAIN');
    expect(existsSync(join(root, 'obsolete.gd'))).toBe(false);
    expect(compactInputs.join('')).not.toContain('PRIVATE_');
    expect(compactInputs.join('')).not.toContain('scripts/pawn.gd');
    expect(JSON.stringify(requests[2]!.input)).toContain('Final tool round');
    expect(requests[3]!.toolChoiceNone).toBe(true);
    for (const request of [requests[2]!, requests[3]!]) {
      const input = rows(request);
      const changes = receipts(request);
      expect(changes).toHaveLength(4);
      expect(changes[0]).toEqual({ sequence: 1, tool: 'workspace.write', written: ['scripts/pawn.gd'], deleted: [], omittedPaths: 0 });
      expect(changes[3]).toEqual({ sequence: 4, tool: 'builtin.apply_patch',
        written: ['scripts/pawn.gd', 'main.gd'], deleted: ['obsolete.gd'], omittedPaths: 0 });
      const patch = input.findIndex(s => s.includes('"tool":"builtin.apply_patch"'));
      expect(input.findIndex(s => s.includes('"sequence":3'))).toBeLessThan(input.indexOf(before));
      expect(input.indexOf(before)).toBeLessThan(patch);
      expect(patch).toBeLessThan(input.indexOf(after));
      expect(input.join('')).not.toContain('PRIVATE_');
      expect(input.join('')).not.toContain(root);
    }
    await backend.runLiveRoleSession({ ...args, assignment: { ...assignment, milestoneId: 'next',
      handoffRef: handoffPath('next', sessionId, 1, 123457), handoffWritten: false } });
    expect(receipts(requests[4]!)).toHaveLength(0);
    expect(rows(requests[4]!).join('')).not.toContain(before);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('bounds retained receipts and omits unsafe paths without dropping user references', async () => {
    const { backend, assignment } = await fixture();
    const requests: ModelTurnRequest[] = [];
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      if (request.instructions.includes('context compactor')) {
        yield completed([], JSON.stringify({ lastCompletedAction: 'Summary.' }));
        return;
      }
      requests.push(structuredClone(request));
      if (requests.length > 1) { yield completed([]); return; }
      yield highUsage;
      yield completed([
        ...Array.from({ length: 13 }, (_, i) => call('workspace.write', 'item-' + i, { path: 'file-' + i, content: 'value' })),
        call('builtin.apply_patch', 'large', { patch: ['*** Begin Patch',
          '*** Add File: sk-abcdefghijklmnopqrst.gd', '+value',
          ...Array.from({ length: 10 }, (_, i) => '*** Add File: batch-' + i + '.gd\n+value'),
          '*** End Patch'].join('\n') }),
      ]);
    });
    await backend.runLiveRoleSession({ projectId, sessionId, role: 'executor', maxRounds: 2, assignment,
      latestTurn: 'Write files.', feedback: { takeForInput: vi.fn().mockReturnValueOnce(['Keep this reference.']).mockReturnValue([]) } });
    const input = rows(requests[1]!).join('\n');
    const changes = receipts(requests[1]!);
    expect(changes).toHaveLength(12);
    expect(changes[0].sequence).toBe(3);
    expect(changes.at(-1)).toMatchObject({ sequence: 14, omittedPaths: 3 });
    expect(changes.at(-1).written).toHaveLength(8);
    expect(input).toContain('"omittedEarlierWriteReceipts":2');
    expect(input).toContain('Keep this reference.');
    expect(input).not.toContain('abcdefghijklmnopqrst');
  });
});

describe('Fresh research (D-4.37)', () => {
  it.each(['together', 'adjacent', 'feedback', 'modified', 'failed', 'trailing', 'fenced', 'wrong-ref'] as const)(
    'ends only a current, acknowledged research submission before a redundant timeout (%s)', async mode => {
      const { backend, assignment, root } = await fixture(false);
      assignment.investigation = true;
      const runtime = backend.runtimes.get(projectId)!.runtime;
      await runtime.commitDurableMutation('check', 'fx', 'CHECKLIST_COMMITTED', 'controller', {
        checklist: { id: 'fx', subject: 'Research', activity: 'INVESTIGATE', reasonId: 'source', generation: 3, state: 'EXEC' },
      });
      await runtime.commitDurableMutation('ms', milestoneId, 'MILESTONE_UPSERTED', 'controller', {
        milestone: { id: milestoneId, state: 'RUNNING', revision: 2, assignedSessionId: sessionId,
          ownerCoordinatorId: 'coord-' + projectId, ownershipEpoch: 1, workGroupId: 'wg',
          dependencyIds: [], targetChecklistGenerations: { fx: 3 } },
      });
      const write = call('documents.write', 'save', { docRef: handoffRef, content: 'Findings, evidence and limits' });
      const checkpoint = call('execution.checkpoint', 'submit', {
        handoffRef: mode === 'wrong-ref' ? handoffRef.replace('a1.md', 'a2.md') : handoffRef,
        summary: 'ready for review',
      });
      const batches = mode === 'adjacent' || mode === 'modified' ? [[write], [checkpoint]] : [[write, checkpoint]];
      if (mode === 'failed') batches[0]!.unshift(call('workspace.write', 'blocked', { path: 'source.js', content: 'no' }));
      if (mode === 'trailing') batches[0]!.push(call('workspace.write', 'later', { path: 'later.md', content: 'late change' }));
      if (mode === 'fenced') vi.spyOn(runtime, 'isScopeFenced').mockImplementation(id => id === milestoneId);
      const seen: ModelTurnRequest[] = [];
      vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
        seen.push(structuredClone(request));
        const batch = batches[seen.length - 1];
        if (mode === 'modified' && seen.length === 2) writeFileSync(join(root, handoffRef), 'external change');
        if (batch) yield completed(batch, '');
        else yield { type: 'error' as const, code: 'STREAM_IDLE_TIMEOUT', message: 'fixture timeout', retryable: true };
      });
      const feedback = { takeForInput: () => mode === 'feedback' && seen.length === 1 ? ['new user reference'] : [] };
      const result = await backend.runLiveRoleSession({ projectId, sessionId, role: 'executor', maxRounds: 4,
        latestTurn: 'Conduct the research.', assignment, assignmentCurrent: () => true, feedback });
      if (mode === 'together' || mode === 'adjacent') {
        expect(seen).toHaveLength(batches.length);
        expect(result.error).toBeUndefined();
        expect(result).toMatchObject({ replyText: expect.stringContaining('Independent review pending') });
        expect(result.steps.map(s => s.status)).toEqual(['done', 'done']);
      } else {
        expect(seen).toHaveLength(batches.length + 1);
        expect(result.error).toContain('STREAM_IDLE_TIMEOUT');
        if (mode === 'feedback') expect(JSON.stringify(seen.at(-1)?.input)).toContain('new user reference');
        if (mode === 'trailing') expect(readFileSync(join(root, 'later.md'), 'utf8')).toBe('late change');
      }
      expect(runtime.getState().milestones[milestoneId]?.reviewVerdict).toBeUndefined();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['web_search', 'code_interpreter'])('propagates Stop to a hosted %s and ignores late results', async tool => {
    const { backend, assignment, run, handler } = await fixture(false);
    assignment.investigation = true;
    const events: Array<{ title: string; detail: unknown }> = [];
    backend.projectSessions.set(projectId, [{ sessionId, role: 'executor', state: 'RUNNING', events,
      contextEpoch: 1, compactionCount: 0 }]);
    const model = vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* () {
      yield completed([call('builtin.' + tool, 'in-flight', tool === 'web_search' ? { query: 'fixture' } : { code: 'print(1)' })]);
    });
    let observed: AbortSignal | null | undefined;
    vi.mocked(globalThis.fetch).mockImplementationOnce(async (_, init) => {
      observed = init?.signal;
      await handler.handle({ type: 'CONTROL_STOP', id: 'cancel-tool', projectId });
      return Response.json({ output_text: 'late answer', output: [{ type: tool + '_call', status: 'completed' }] });
    });
    const result = await run();
    expect(observed?.aborted).toBe(true);
    expect(result.steps).toMatchObject([{ label: 'builtin.' + tool, status: 'failed' }]);
    expect(assignment.searchReceipts).toBeUndefined();
    expect(model).toHaveBeenCalledOnce();
    expect(JSON.stringify(events)).not.toContain('late answer');
  });

  it('records only successful search IDs for the assignment and omits query and source text from its search event', async () => {
    const { backend, assignment, run } = await fixture(false);
    assignment.investigation = true;
    const events: Array<{ title: string; detail: unknown }> = [];
    backend.projectSessions.set(projectId, [{ sessionId, role: 'executor', state: 'RUNNING', events,
      contextEpoch: 1, compactionCount: 0 }]);
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({ output_text: 'returned passage',
      output: [{ type: 'web_search_call', status: 'completed', action: { sources: [{ url: 'https://example.org/source' }] } }] }));
    let sent = false;
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* () {
      if (sent) return yield completed([]);
      sent = true;
      yield completed([call('builtin.web_search', 'search-once', { query: 'local query' })]);
    });
    await run();
    expect(assignment.searchReceipts).toEqual([{ id: expect.stringMatching(/^WS-/), sources: 1, hasSummary: true }]);
    const event = events.find(e => e.title === 'Tool Call: builtin.web_search');
    expect(event?.detail).toMatchObject({ ok: true, receipt: { id: assignment.searchReceipts![0]!.id } });
    expect(JSON.stringify(event)).not.toMatch(/local query|returned passage|example\.org/);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['markdown', 'html', 'other-project', 'executor', 'failed-search', 'wrong-url'] as const)(
    'matches only a reviewer’s cited URL against this project’s completed searches (D-4.46, %s)', async mode => {
      const { backend, root } = await fixture(false);
      const id = 'WS-0123456789abcdef';
      const article = 'https://example.org/article';
      const hash = (url: string) => createHash('sha256').update(url).digest('hex');
      const unused = hash('https://example.org/not-cited');
      const archived = (owner: string, ok: boolean) => ({
        projectId: owner, sessionId: 'exec-prior-' + owner, role: 'executor', state: 'CLOSED', archived: true,
        events: [{ seq: 1, timestamp: 1, kind: 'TOOL', title: 'Tool Call: builtin.web_search',
          summary: 'private prior search summary', detail: { ok, receipt: {
            id, hasSummary: true, sourceSha256: [unused, hash(article)],
          } } }],
      });
      backend.projectSessions.set('unrelated-project', [archived('unrelated-project', true)]);
      if (mode !== 'other-project') {
        backend.projectSessions.set(projectId, [archived(projectId, mode !== 'failed-search')]);
      }
      const url = mode === 'wrong-url' ? article + '-different' : article;
      const path = mode === 'html' ? 'paper.html' : 'paper.md';
      const source = mode === 'html' ? '<a href="' + url + '">Source</a>' : '[Source](' + url + ')';
      const paper = 'Evidence\n\n' + id + ' ' + source + '\n';
      writeFileSync(join(root, path), paper);
      const seen: ModelTurnRequest[] = [];
      vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
        seen.push(structuredClone(request));
        yield completed(seen.length === 1 ? [call('workspace.read', 'inspect-paper', { path })] : []);
      });
      const result = await backend.runLiveRoleSession({
        projectId, sessionId: 'inspect', role: mode === 'executor' ? 'executor' : 'reviewer',
        maxRounds: 3, latestTurn: 'Inspect the report.',
      });
      expect(result.steps).toMatchObject([{ label: 'workspace.read', status: 'done' }]);
      expect(seen).toHaveLength(2);
      const input = seen[1]!.input;
      expect(input).toContainEqual({ type: 'function_call_output', call_id: 'inspect-paper', output: paper });
      const prefix = 'SEARCH_REFERENCE_MATCHES\n';
      const messages = input.flatMap(row => 'role' in row && row.role === 'developer' &&
        typeof row.content === 'string' && row.content.startsWith(prefix) ? [row.content] : []);
      if (mode === 'markdown' || mode === 'html') {
        expect(messages).toHaveLength(1);
        const data = JSON.parse(messages[0]!.slice(prefix.length));
        expect(data.matches).toEqual([{ id, position: 2, line: 3, column: expect.any(Number), readIndex: expect.any(Number) }]);
        expect(data.note).toEqual(expect.any(String));
        expect(messages[0]).not.toContain('example.org');
      } else {
        expect(messages).toEqual([]);
      }
      const serialized = JSON.stringify(input);
      for (const secret of [unused, hash(article), 'unrelated-project', 'private prior search summary', 'not-cited']) {
        expect(serialized).not.toContain(secret);
      }
      expect(globalThis.fetch).not.toHaveBeenCalled();
    },
  );

  it('distinguishes sandbox networking from optional hosted tools by role and current grant (D-4.39)', async () => {
    const { backend, assignment } = await fixture(false);
    assignment.investigation = true;
    const requests: ModelTurnRequest[] = [];
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      requests.push(structuredClone(request));
      if (requests.length === 2) {
        // A tool offered for this turn is revoked while the provider is answering.
        backend.appEnabledFeatures['builtin:web_search'] = false;
        yield completed([call('builtin.web_search', 'revoked', { query: 'fixture' })]);
      } else yield completed([]);
    });
    const context = { projectId, latestTurn: 'Assess the evidence.', maxRounds: 3 };
    await backend.runLiveRoleSession({ ...context, role: 'coordinator', sessionId: 'coord-' + projectId });
    const run = () => backend.runLiveRoleSession({
      ...context, role: 'executor', sessionId, assignment, assignmentCurrent: () => true,
    });
    expect((await run()).steps).toMatchObject([{ label: 'builtin.web_search', status: 'failed' }]);
    await run();
    backend.appEnabledFeatures['builtin:code_interpreter'] = false;
    await run();
    const check = (index: number, expected: string[]) => {
      const request = requests[index]!;
      const offered = request.tools!.map(t => t.name).filter(n => ['builtin.web_search', 'builtin.code_interpreter'].includes(n));
      expect(offered).toEqual(expected);
      const message = request.input.find(m => 'role' in m && m.role === 'developer' && String(m.content).includes('Sandbox allowNetwork'));
      expect(message).toMatchObject({ content: expect.stringContaining('Respect offline instructions') });
      expect(message).toMatchObject({ content: expect.stringContaining('at session start: ' + (expected.join(', ') || 'none') + '.') });
    };
    check(0, ['builtin.web_search']);
    check(1, ['builtin.code_interpreter', 'builtin.web_search']);
    check(3, ['builtin.code_interpreter']);
    check(4, []);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('authors linked documents in a fresh project with restricted tools and preserves existing files', async () => {
    const { backend, assignment, root } = await fixture(false);
    assignment.investigation = true;
    const docs = new Map<string, string>();
    const write = (path: string, content = 'draft') => call('workspace.write', path, { path, content });
    const denied = ['main.ts', '../escaped.md', '.agent-idea/docs/checklists/other.md',
      'AGENT.md', 'AGENT.EXE.md', 'AGENTS.md', 'folder/../unsafe.html', 'unrelated.md'];
    writeFileSync(join(root, 'unrelated.md'), 'existing');
    const batches = [
      [write('paper/index.html', '<a href="study.md">결과</a>'), write('paper/study.md')],
      [write('paper/study.md', '# 결과'), ...denied.map(path => write(path)), write('empty.md', '  '),
        call('builtin.apply_patch', 'patch', {}), call('builtin.workspace_exec', 'shell', {}),
        call('builtin.image_generation', 'image', {}), call('attachments.import_model', 'import', {})],
      [call('documents.write', 'blank', { docRef: handoffRef, content: '' }),
        call('execution.checkpoint', 'premature', { handoffRef, summary: 'not ready' })],
      [call('documents.write', 'ok', { docRef: handoffRef, content: 'Results and limits in paper/study.md' }),
        call('execution.checkpoint', 'checkpoint', { handoffRef, summary: 'done' })],
      [],
      [write('paper/study.md', 'attempt to overwrite')],
      [],
      [write('stale.md')],
      [],
    ];
    const requests: ModelTurnRequest[] = [];
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      requests.push(structuredClone(request));
      yield completed(batches[requests.length - 1] ?? []);
    });
    const run = (isCurrent = () => true) => backend.runLiveRoleSession({
      projectId, sessionId, role: 'executor', assignment, maxRounds: 8, researchDocuments: docs,
      assignmentCurrent: isCurrent, latestTurn: '종합적으로 연구해줘.',
    });
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(result.steps.map(s => s.status)).toEqual([
      'done', 'done', 'done', ...Array(denied.length + 7).fill('failed'), 'done', 'done',
    ]);
    const tools = requests[0]!.tools!.map(t => t.name);
    for (const name of ['workspace.write', 'builtin.web_search', 'builtin.code_interpreter']) expect(tools).toContain(name);
    for (const name of ['builtin.workspace_exec', 'builtin.apply_patch', 'attachments.import_model', 'builtin.image_generation']) {
      expect(tools).not.toContain(name);
    }
    expect(JSON.stringify(requests[0]!.input)).toContain('INVESTIGATE (RESTRICTED)');
    expect(JSON.stringify(requests[0]!.input)).not.toContain('VERIFY ONLY');
    expect(readFileSync(join(root, 'paper/study.md'), 'utf8')).toBe('# 결과');
    expect(readFileSync(join(root, 'unrelated.md'), 'utf8')).toBe('existing');
    expect(assignment.handoffWritten).toBe(true);
    writeFileSync(join(root, 'paper/study.md'), 'changed by another owner');
    expect((await run()).steps[0]?.status).toBe('failed');
    expect(readFileSync(join(root, 'paper/study.md'), 'utf8')).toBe('changed by another owner');
    const alreadySent = requests.length;
    expect(await run(() => false)).toMatchObject({ steps: [], replyText: expect.stringContaining('Assignment superseded') });
    expect(requests).toHaveLength(alreadySent);
    // A request that becomes stale while the model is answering is rejected at dispatch.
    const inFlight = await run(() => requests.length === alreadySent);
    expect(inFlight.steps).toMatchObject([{ label: 'workspace.write', status: 'failed' }]);
    expect(existsSync(join(root, 'stale.md'))).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('dispatches a study and refuses a PASS backed only by an automatic diagnostic', async () => {
    const { backend } = await fixture();
    const runtime = backend.runtimes.get(projectId)!.runtime;
    await runtime.commitDurableMutation('source', 'fx', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: { id: 'fx', subject: '종합적으로 연구해줘.', reasonId: 'source', generation: 3, state: 'NEW',
        activity: 'INVESTIGATE', requiresSourceChange: false },
    });
    await runtime.commitDurableMutation('ms', milestoneId, 'MILESTONE_UPSERTED', 'controller', {
      milestone: { id: milestoneId, state: 'PLANNED', revision: 2, ownerCoordinatorId: 'coord-' + projectId,
        ownershipEpoch: 1, workGroupId: 'wg', dependencyIds: [], targetChecklistGenerations: { fx: 3 } },
    });
    const turns = vi.spyOn(backend, 'runLiveRoleSession').mockImplementation(async turn => ({
      replyText: 'No findings provided', modelId: 'fixture', totalCachedTokens: 0, totalInputTokens: 0, steps: [],
      ...(turn.role === 'reviewer' ? { inspectedBeforeVerdict: true, reviewVerdict: { verdict: 'PASS', summary: 'unsupported' } } : {}),
    }));
    await backend.runLiveProjectPipeline(projectId);
    const roles = (role: string) => turns.mock.calls.map(([turn]) => turn).filter(t => t.role === role);
    expect(roles('coordinator')[0]?.latestTurn).toContain('activity=INVESTIGATE');
    expect(roles('executor')).toHaveLength(2);
    for (const turn of roles('executor')) {
      expect(turn.assignment).toMatchObject({ investigation: true, implementation: false });
      expect(turn.recallCue).toContain('종합적으로 연구해줘.');
      expect(turn.recallCue).not.toContain('HANDOFF');
      expect(turn.requiresEdit).toBe(false);
      expect(turn.latestTurn).toContain('Research the assigned question');
      expect(turn.latestTurn).not.toContain('Verify only');
    }
    expect(roles('executor')[0]?.researchDocuments).toBe(roles('executor')[1]?.researchDocuments);
    expect(roles('reviewer')[0]?.workingContext).toContain('Verify central citations');
    expect(roles('reviewer')[0]?.recallCue).toBe('종합적으로 연구해줘.');
    expect(roles('reporter')[0]?.recallCue).toBe('종합적으로 연구해줘.');
    expect(roles('reviewer')[0]?.workingContext).toContain('ASSIGNMENT_DOCUMENTS');
    expect(roles('executor')[0]?.workingContext).toContain('Specification evidence at dispatch');
    expect(runtime.getState().milestones[milestoneId]?.specificationEvidence).toMatchObject([{ status: 'UNAVAILABLE' }]);
    expect(roles('reviewer')[0]?.workingContext).toContain('Current research searches (last 24): []');
    expect(roles('reporter')[0]?.workingContext).toContain('Missing authored research HANDOFF');
    expect(runtime.getState().milestones[milestoneId]).toMatchObject({ state: 'BLOCKED', reviewVerdict: 'PARTIAL' });
    expect(runtime.getState().checklists.fx?.state).not.toBe('DONE');
  });
});

describe('Current execution assignment (D-4.22c)', () => {
  it('survives warm reuse and mid-turn compaction, keeps integration active and binds receipts to the exact attempt', async () => {
    const { backend, run, assignment, root } = await fixture();
    const slot = {
      sessionId, role: 'executor', state: 'RUNNING', events: [], contextEpoch: 2, compactionCount: 0,
      rollingTurns: [{ role: 'user', content: 'old slot turn' }], workingDigest: ['old slot digest'],
      lastCompactionSummary: { fromContextEpoch: 1, toContextEpoch: 2, lastCompletedAction: 'old slot ms-v2-1',
        pendingNextSteps: ['old slot handoff'], recalledMemoryHighlights: ['old slot lesson'] },
    };
    const sessions = backend.projectSessions.get(projectId) ?? [];
    backend.projectSessions.set(projectId, [...sessions, slot]);
    const requests: ModelTurnRequest[] = [];
    const stale = short.replace('ms-v3-1', 'ms-v2-1');
    const batches = [
      [call('workspace.write', 'helper', { path: 'helper.js', content: 'export const helper = true' })],
      [call('workspace.read', 'first', { path: 'helper.js' })],
      [call('workspace.read', 'again', { path: 'helper.js' })],
      [call('documents.write', 'wrong', { docRef: stale, content: 'bad' }),
        call('execution.checkpoint', 'wrong-checkpoint', { summary: 'wrong', handoffRef: stale })],
      [call('workspace.write', 'wire', { path: 'index.js', content: 'import "./helper.js"' })],
      [call('documents.write', 'current', { docRef: short, content: 'Actual executor HANDOFF' }),
        call('execution.checkpoint', 'receipt', { summary: 'ready', handoffRef: short })],
      [],
    ];
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      if (request.instructions.includes('context compactor')) {
        yield completed([], JSON.stringify({ lastCompletedAction: 'saved helper', pendingNextSteps: ['Use stale ms-v2-1'] }));
        return;
      }
      requests.push(structuredClone(request));
      yield { type: 'usage' as const, inputTokens: requests.length === 1 ? 1_000_000 : 100, outputTokens: 10, cachedTokens: 0 };
      yield completed(batches[requests.length - 1] ?? []);
    });
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(slot.compactionCount).toBe(1);
    expect(requests).toHaveLength(7);
    for (const [i, request] of requests.entries()) {
      const input = JSON.stringify(request.input);
      expect(input).not.toContain('old slot');
      expect(input).toContain('Original acceptance');
      expect(input).toContain('Current user reference');
      expect(input).toContain('Work only on ms-v3-1.');
      expect(JSON.stringify(request.input.filter(row => 'role' in row && row.role === 'developer'))).not.toContain('ms-v2-1');
      const pins = request.input.filter(row => 'role' in row && String(row.content).startsWith('CURRENT_EXECUTOR_ASSIGNMENT:'));
      expect(pins).toHaveLength(1);
      const pin = pins[0]!;
      expect('content' in pin && JSON.parse(String(pin.content).split('\n')[1]!)).toMatchObject({
        milestoneId, revision: 2, generationVector: { fx: 3 }, handoffRef, implementation: true,
      });
      const progress = request.input.filter(row => 'role' in row && String(row.content).startsWith('EXECUTOR_PROGRESS:')).at(-1)!;
      expect('content' in progress && JSON.parse(String(progress.content).split('\n')[1]!)).toMatchObject({
        remainingToolRounds: 8 - i, sourceEditObserved: i > 0,
      });
      if (i >= 2) {
        const previous = requests[i - 1]!.input;
        expect(request.input.slice(0, previous.length)).toEqual(previous);
        expect(request.input[previous.length]).toMatchObject({ type: 'function_call' });
        expect(request.input[previous.length + 1]).toMatchObject({ type: 'function_call_output' });
      }
    }
    expect(JSON.stringify(requests[3]!.input)).toContain('Finish wiring');
    expect(JSON.stringify(requests[4]!.input)).toContain('WRONG_HANDOFF_REF');
    expect(JSON.stringify(requests[4]!.input)).not.toContain('Verify the current result');
    expect(result.steps.filter(s => s.status === 'failed').map(s => s.label)).toEqual(['documents.write', 'execution.checkpoint']);
    expect(assignment.handoffWritten).toBe(true);
    expect(readFileSync(join(root, handoffRef), 'utf8')).toBe('Actual executor HANDOFF');
    for (const path of [short, stale]) expect(existsSync(join(root, path))).toBe(false);
    const receipt = requests[6]!.input.find(row => 'type' in row && row.type === 'function_call_output' && row.call_id === 'receipt');
    expect(receipt && 'output' in receipt && JSON.parse(receipt.output)).toMatchObject({ handoffRef });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('offers a verification-only executor no source mutation even when it fabricates write calls', async () => {
    const { run, root, assignment } = await fixture(false);
    let rounds = 0;
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      const tools = request.tools?.map(t => t.name);
      for (const name of ['workspace.write', 'builtin.apply_patch', 'attachments.import_model', 'builtin.workspace_exec']) {
        expect(tools).not.toContain(name);
      }
      yield completed(rounds++ ? [] : [
        call('workspace.write', 'blocked', { path: 'bad.js', content: 'bad' }),
        call('documents.write', 'checklist', { docRef: handoffRef, checklistId: 'fx', content: 'bad' }),
        call('documents.write', 'handoff', { docRef: handoffRef, content: 'verified' }),
      ]);
    });
    const result = await run();
    expect(result.steps.map(s => s.status)).toEqual(['failed', 'failed', 'done']);
    expect(assignment.handoffWritten).toBe(true);
    expect(existsSync(join(root, 'bad.js'))).toBe(false);
    expect(readFileSync(join(root, handoffRef), 'utf8')).toBe('verified');
  });

  it('keeps Claude schemas stable across final summary and verdict while enforcing the last-round host grant', async () => {
    const { backend, assignment } = await fixture(false);
    backend.credentials.anthropic = 'sk-ant-fixture';
    backend.catalogCache = ANTHROPIC_FALLBACK_MODELS;
    const calls: ModelTurnRequest[] = [];
    vi.spyOn(AnthropicMessagesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      calls.push(structuredClone(request));
      if (request.toolChoiceNone) yield completed([]);
      else if (calls.length === 4) yield completed([
        call('documents.list', 'unexpected', {}),
        call('review.submit_verdict', 'verdict', { verdict: 'PARTIAL', summary: 'Missing evidence' }),
      ]);
      else yield completed([call('documents.list', 'initial', {})], '');
    });
    const base = { projectId, sessionId, latestTurn: 'Inspect artifacts.', overrideModelId: 'claude-sonnet-5-6' };
    const executor = await backend.runLiveRoleSession({ ...base, role: 'executor', maxRounds: 1, assignment });
    expect(executor.error).toBeUndefined();
    expect(calls[1]?.toolChoiceNone).toBe(true);
    expect(calls[1]?.tools?.map(t => t.name)).not.toContain('workspace.write');
    const reviewer = await backend.runLiveRoleSession({ ...base, role: 'reviewer', maxRounds: 2 });
    expect(reviewer.steps.map(s => [s.label, s.status])).toEqual([
      ['documents.list', 'done'], ['documents.list', 'failed'], ['review.submit_verdict', 'done'],
    ]);
    expect(calls).toHaveLength(4);
    for (const i of [0, 2]) {
      const before = calls[i]!, after = calls[i + 1]!;
      expect(after.tools).toEqual(before.tools);
      expect(after.input.slice(0, before.input.length)).toEqual(before.input);
      expect(after.input[before.input.length]).toMatchObject({ type: 'function_call', call_id: 'initial' });
      expect(after.input[before.input.length + 1]).toMatchObject({ type: 'function_call_output', call_id: 'initial' });
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('keeps host diagnostics out of authored evidence and declines uninspected PASS within the original retry budget', async () => {
    const { backend, root } = await fixture();
    const runtime = backend.runtimes.get(projectId)!.runtime;
    await runtime.commitDurableMutation('source', 'fx', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: { id: 'fx', subject: 'Loss effect', reasonId: 'source', generation: 3, state: 'NEW', requiresSourceChange: true },
    });
    await runtime.commitDurableMutation('ms', milestoneId, 'MILESTONE_UPSERTED', 'controller', {
      milestone: { id: milestoneId, state: 'PLANNED', revision: 2, ownerCoordinatorId: 'coord-' + projectId,
        ownershipEpoch: 1, workGroupId: 'wg', dependencyIds: [], targetChecklistGenerations: { fx: 3 } },
    });
    const turns = vi.spyOn(backend, 'runLiveRoleSession').mockImplementation(async turn => ({
      replyText: 'helper only', modelId: 'fixture', totalCachedTokens: 0, totalInputTokens: 0,
      steps: turn.role === 'executor' ? [{ label: 'workspace.write', status: 'done', sourceChanged: true }] : [],
      ...(turn.role === 'reviewer' ? { reviewVerdict: { verdict: 'PASS', summary: 'untested' } } : {}),
    }));
    await backend.runLiveProjectPipeline(projectId);
    const roles = (role: string) => turns.mock.calls.map(([turn]) => turn).filter(t => t.role === role);
    const executors = roles('executor');
    expect(executors).toHaveLength(2);
    for (const turn of executors) {
      expect(turn.maxRounds).toBe(12);
      const a = turn.assignment as ExecutorAssignment;
      expect(a).toMatchObject({ milestoneId, revision: 2, implementation: true, handoffWritten: false });
      expect(readFileSync(join(root, a.handoffRef), 'utf8')).toContain('Controller diagnostic only');
    }
    for (const turn of roles('reviewer')) expect(turn.workingContext).toContain('HANDOFF refs: []');
    expect(roles('reporter')[0]?.workingContext).toContain('Executor HANDOFF: none');
    expect(roles('reporter')[0]?.workingContext).toContain('"verdict":"PARTIAL"');
    expect(runtime.getState().milestones[milestoneId]).toMatchObject({ state: 'BLOCKED', reviewVerdict: 'PARTIAL', liveAttemptCount: 2 });
    expect(runtime.getState().checklists.fx?.state).not.toBe('DONE');
  });
});
