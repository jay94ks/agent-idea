import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as models from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

const projectId = 'explorer-fixture';
const input = {
  trigger: 'opportunity', focus: 'framing', language: 'en', modelId: 'claude-sonnet-5-6',
  question: 'What would make the current view easier to read?',
  evidence: 'The view works well on a desktop. Keep the visible status count.',
};
const recommendation = {
  outcome: 'experiment', summary: 'The count may become hard to find at narrow widths.',
  candidates: [{
    title: 'Keep the count in the same position', source: 'Wayfinding, a proposed analogy',
    mechanism: 'A stable landmark reduces search.', mapping: 'A fixed sign corresponds to the count label.',
    limit: 'A landmark can obscure other content.', prediction: 'People will find the count sooner.',
    test: 'Compare two disposable layouts at the same width.', rejectIf: 'Search takes as long or other text overflows.',
  }],
};
const usage = { type: 'usage' as const, inputTokens: 117, outputTokens: 29, cachedTokens: 0 };
const completion = (result: unknown) => ({
  type: 'completed' as const, responseId: 'fixture', outputText: JSON.stringify(result), toolCalls: [],
});

const roots: string[] = [];
const handlers: BackendIpcHandler[] = [];
function temp() {
  const root = mkdtempSync(join(tmpdir(), 'explorer-session-'));
  roots.push(root);
  return root;
}
afterEach(() => {
  vi.useRealTimers();
  for (const handler of handlers.splice(0)) handler.shutdown();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function fixture() {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network in Explorer tests'));
  vi.spyOn(models, 'fetchAnthropicModelCatalog').mockResolvedValue({
    fromLiveApi: true, models: models.ANTHROPIC_FALLBACK_MODELS, error: undefined,
  });
  const stream = vi.spyOn(models.AnthropicMessagesProvider.prototype, 'runTurn')
    .mockImplementation(async function* () { yield usage; yield completion(recommendation); });
  const handler = new BackendIpcHandler(temp());
  handlers.push(handler);
  const send = (type: string, id: string, extra: object = {}) => handler.handle({ type, id, projectId, ...extra });
  const opened = await send('PROJECT_OPEN_FOLDER', 'open', { name: projectId, targetDir: temp() });
  expect(opened.ok).toBe(true);
  const workspace = (opened.data as { project: { source: { managedWorkspaceRef: string } } }).project.source.managedWorkspaceRef;
  const backend = handler as unknown as {
    runtimes: Map<string, { runtime: ProjectRuntime }>;
    runLiveProjectPipeline(id: string): Promise<void>;
    runLiveRoleSession(params: object): Promise<unknown>;
  };
  const pipeline = vi.spyOn(backend, 'runLiveProjectPipeline');
  const role = vi.spyOn(backend, 'runLiveRoleSession');
  const runtime = backend.runtimes.get(projectId)!.runtime;
  const configure = async () => {
    const response = await handler.handle({ type: 'SET_ANTHROPIC_API_KEY', id: 'key', apiKey: 'sk-ant-local-fixture' });
    expect(response.ok).toBe(true);
  };
  const run = (id: string) => send('EXPLORER_RUN', id, { input });
  const state = (project = projectId) => send('EXPLORER_GET_STATE', 'state', { projectId: project });
  const cancel = (requestId: string) => send('EXPLORER_CANCEL', 'cancel-' + requestId, { requestId });
  const assertAdvisory = () => {
    expect(pipeline).not.toHaveBeenCalled();
    expect(role).not.toHaveBeenCalled();
    expect(runtime.getState().milestones).toEqual({});
    expect(runtime.getState().deskRequests ?? {}).toEqual({});
    expect(fetch).not.toHaveBeenCalled();
  };
  return { handler, stream, run, state, cancel, runtime, configure, workspace, assertAdvisory };
}

// Deliberately deliver an answer even if the provider has received cancellation.
function holdResponse(stream: Awaited<ReturnType<typeof fixture>>['stream']) {
  let release!: () => void;
  let started!: (signal: AbortSignal) => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const entered = new Promise<AbortSignal>(resolve => { started = resolve; });
  stream.mockImplementationOnce(async function* (_turn, signal) {
    started(signal);
    await gate;
    yield completion(recommendation);
  });
  const startedSignal = (pending: ReturnType<BackendIpcHandler['handle']>) => Promise.race([
    entered,
    pending.then(result => { throw new Error('Explorer stopped before dispatch: ' + (result.error ?? 'unexpected success')); }),
  ]);
  return { release, startedSignal };
}

describe('Quick Explorer through backend IPC with a scripted provider', () => {
  it('requires the selected provider, settles one turn once, and keeps advice separate from other work', async () => {
    const { handler, stream, configure, run, state, runtime, workspace, assertAdvisory } = await fixture();
    expect(await run('unconfigured')).toMatchObject({ ok: false, error: 'EXPLORER_UNAVAILABLE' });
    expect(stream).not.toHaveBeenCalled();
    const other = await handler.handle({
      type: 'PROJECT_OPEN_FOLDER', id: 'open-other', projectId: 'other', name: 'other', targetDir: temp(),
    });
    expect(other.ok).toBe(true);
    await configure();
    writeFileSync(join(workspace, 'private.txt'), 'private project content');
    const used = () => runtime.budget.getUsedTokens(projectId);
    const before = used();
    const success = await run('first');
    const session = {
      requestId: 'first', trigger: input.trigger, focus: input.focus, modelId: input.modelId,
      timestamp: expect.any(Number), result: recommendation, usage: { inputTokens: 117, outputTokens: 29 },
    };
    expect(success).toMatchObject({ ok: true, data: { running: false, session } });
    expect(await state()).toMatchObject({ ok: true, data: { running: false, session } });
    expect((await state('other')).data).toEqual({ running: false });
    expect(await run('first')).toMatchObject({ ok: false, error: 'EXPLORER_DUPLICATE' });
    expect(stream).toHaveBeenCalledTimes(1);
    const turn = stream.mock.calls[0]![0];
    expect(turn).toMatchObject({
      model: input.modelId, tools: [], toolChoiceNone: true, maxOutputTokens: 2048, store: false, disableRetries: true,
    });
    expect(turn.input).toEqual([{ role: 'user', content: JSON.stringify({ question: input.question, evidence: input.evidence }) }]);
    expect(JSON.stringify(turn)).not.toContain('private project content');
    expect(used() - before).toBe(usage.inputTokens + usage.outputTokens);
    const question = { outcome: 'question', summary: 'A preference is missing.', question: 'Which view matters most?', candidates: [] };
    stream.mockImplementationOnce(async function* () { yield usage; yield completion(question); });
    expect(await run('ask')).toMatchObject({ ok: true, data: { session: { result: question } } });
    expect(runtime.getState().checklists).toEqual({});
    assertAdvisory();
  });

  it('refuses concurrent work and discards a late result after a checklist generation changes', async () => {
    const { stream, configure, run, state, runtime, assertAdvisory } = await fixture();
    await configure();
    await runtime.commitDurableMutation('seed', 'task', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: { id: 'task', subject: 'Assess readability', generation: 1, state: 'NEW', reasonId: 'source' },
    });
    const { release, startedSignal } = holdResponse(stream);
    const pending = run('review');
    try {
      await startedSignal(pending);
      expect(await state()).toMatchObject({ ok: true, data: { running: true, requestId: 'review' } });
      expect(await run('overlap')).toMatchObject({ ok: false, error: 'EXPLORER_BUSY' });
      expect(stream).toHaveBeenCalledTimes(1);
      await runtime.commitDurableMutation('revise', 'task', 'CHECKLIST_GENERATION_BUMPED', 'controller', {
        checklistId: 'task', generation: 2,
      });
      expect(runtime.getState().checklists.task?.generation).toBe(2);
    } finally { release(); }
    expect(await pending).toMatchObject({ ok: false, error: 'EXPLORER_STALE' });
    expect((await state()).data).toEqual({ running: false });
    assertAdvisory();
  });

  it('cancels an outstanding turn and retains the reservation when usage is unknown', async () => {
    const { stream, configure, run, cancel, state, runtime, assertAdvisory } = await fixture();
    await configure();
    const before = runtime.budget.getUsedTokens(projectId);
    const { release, startedSignal } = holdResponse(stream);
    const pending = run('running');
    try {
      const signal = await startedSignal(pending);
      expect(runtime.budget.getUsedTokens(projectId)).toBeGreaterThan(before);
      expect(await cancel('old-request')).toMatchObject({ ok: false, error: 'EXPLORER_STALE' });
      expect(signal.aborted).toBe(false);
      expect((await cancel('running')).ok).toBe(true);
      expect(signal.aborted).toBe(true);
    } finally { release(); }
    expect(await pending).toMatchObject({ ok: false, error: 'EXPLORER_CANCELLED' });
    expect((await state()).data).toEqual({ running: false });
    expect(runtime.budget.getUsedTokens(projectId)).toBeGreaterThan(before);
    expect(stream).toHaveBeenCalledTimes(1);
    assertAdvisory();
  });

  it('enforces the 60-second deadline even when the provider ignores cancellation and later completes', async () => {
    const { stream, configure, run, state, assertAdvisory } = await fixture();
    await configure();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { release, startedSignal } = holdResponse(stream);
    const pending = run('slow');
    try {
      const signal = await startedSignal(pending);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signal.aborted).toBe(true);
      expect(await pending).toMatchObject({ ok: false, error: 'EXPLORER_TIMEOUT' });
    } finally {
      release();
      vi.useRealTimers();
    }
    expect((await state()).data).toEqual({ running: false });
    expect(stream).toHaveBeenCalledTimes(1);
    assertAdvisory();
  });

  it('rejects denied budgets, tool events, partial responses and invalid JSON without retries or effects', async () => {
    const { stream, configure, run, state, runtime, workspace, assertAdvisory } = await fixture();
    await configure();
    vi.spyOn(runtime.budget, 'reserve').mockReturnValueOnce({ granted: false, reason: 'PROJECT_BUDGET_EXHAUSTED' });
    expect(await run('budget')).toMatchObject({ ok: false, error: 'EXPLORER_BUDGET' });
    expect(stream).not.toHaveBeenCalled();
    const args = { path: 'forbidden.txt', content: 'never run' };
    const call = { callId: 'malicious', name: 'workspace.write', parsedArguments: args, argumentsJson: JSON.stringify(args) };
    stream.mockImplementationOnce(async function* () {
      yield { type: 'tool_call_ready' as const, call };
      yield completion(recommendation);
    }).mockImplementationOnce(async function* () {
      yield { ...completion(recommendation), toolCalls: [call] };
    }).mockImplementationOnce(async function* () {
      yield { type: 'text_delta' as const, delta: JSON.stringify(recommendation) };
      yield { type: 'incomplete' as const, reason: 'max_tokens' };
    }).mockImplementationOnce(async function* () {
      yield { ...completion(recommendation), outputText: '{"private":"do not echo"' };
    });
    for (const id of ['event', 'completion']) {
      expect(await run(id)).toMatchObject({ ok: false, error: 'EXPLORER_FAILED' });
    }
    expect(await run('partial')).toMatchObject({ ok: false, error: 'EXPLORER_OUTPUT_LIMIT' });
    const invalid = await run('invalid');
    expect(invalid).toMatchObject({ ok: false, error: 'INVALID_EXPLORER_RESULT' });
    expect(JSON.stringify(invalid)).not.toContain('do not echo');
    expect(stream).toHaveBeenCalledTimes(4);
    expect(existsSync(join(workspace, args.path))).toBe(false);
    expect((await state()).data).toEqual({ running: false });
    assertAdvisory();
  });
});
