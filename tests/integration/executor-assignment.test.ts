import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANTHROPIC_FALLBACK_MODELS, AnthropicMessagesProvider, OpenAIResponsesProvider, getCanonicalToolProfile,
  type ModelTurnRequest, type ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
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
  return { root, backend, assignment, run };
}

function call(name: string, callId: string, args: object): ToolCallItem {
  return { name, callId, parsedArguments: args, argumentsJson: JSON.stringify(args) };
}
const completed = (toolCalls: ToolCallItem[], outputText = 'fixture') =>
  ({ type: 'completed' as const, responseId: 'mock', outputText, toolCalls });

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
