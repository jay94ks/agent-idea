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
    projectMessages: Map<string, object[]>;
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
  const permit = (modelId: string | null) => send('EXPLORER_SET_COORDINATOR', 'permission', { modelId });
  return { handler, stream, run, state, cancel, runtime, configure, workspace, assertAdvisory, permit, backend };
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
  it('resumes only the unanswered committed intake on exact resend without repeating Conversation', async () => {
    const { handler, runtime, configure, backend, stream } = await fixture();
    await configure();
    const text = 'Reaudit the original study using the same independent criteria.';
    backend.projectMessages.set(projectId, [{ id: 'last-user', role: 'user', text, timestamp: 1 }]);
    for (const id of ['other', 'pending']) {
      await runtime.commitDurableMutation('seed-' + id, id, 'CHECKLIST_COMMITTED', 'controller', {
        checklist: { id, subject: id, generation: 1, state: 'NEW',
          reasonId: id === 'pending' ? 'last-user' : 'other-user', activity: 'INVESTIGATE' },
      });
    }
    const start = vi.mocked(backend.runLiveProjectPipeline).mockResolvedValue(undefined);
    const result = await handler.handle({ type: 'CHAT_SEND', id: 'retry', projectId, text });
    expect(result).toMatchObject({ ok: true, data: { resumedIntake: true } });
    expect(start).toHaveBeenCalledWith(projectId, { checklists: new Map([['pending', 1]]), milestones: new Set() });
    expect(stream).not.toHaveBeenCalled();
    expect(Object.keys(runtime.getState().checklists)).toEqual(['other', 'pending']);
    expect(backend.projectMessages.get(projectId)).toHaveLength(2);
  });

  it.each(['enabled', 'disabled', 'revoked', 'budget', 'unrelated', 'withdrawn', 'compact', 'late-spec'] as const)(
    'handles the third-audit follow-up before planning, ending at coverage (%s)', async mode => {
      const { handler, stream, permit, backend, runtime, configure } = await fixture();
      await configure();
      if (mode !== 'disabled') expect((await permit(input.modelId)).ok).toBe(true);
      const source = (n: number) => `Independently audit the same simulation. Save a new private/reaudit-${n}-ko.md.`;
      backend.projectMessages.set(projectId, [
        { role: 'user', id: 'a', text: source(2) },
        { role: 'user', id: 'b', text: mode === 'unrelated' ? 'Prepare an unrelated research note.' : source(3) },
      ]);
      for (const [id, reasonId, state] of [['previous', 'a', 'VERIFY'], ['next', 'b', 'NEW']] as const) {
        await runtime.commitDurableMutation('seed-' + id, id, 'CHECKLIST_COMMITTED', 'controller', {
          checklist: { id, subject: 'Review request ' + id, generation: 1, state, reasonId, activity: 'INVESTIGATE' },
        });
      }
      await runtime.commitDurableMutation('seed-prior', 'prior', 'MILESTONE_UPSERTED', 'controller', {
        milestone: { id: 'prior', state: 'BLOCKED', revision: 1, ownerCoordinatorId: 'coord-' + projectId,
          ownershipEpoch: 1, workGroupId: 'wg-main', targetChecklistGenerations: { previous: 1 }, dependencyIds: [],
          liveAttemptCount: 2, reviewVerdict: 'PARTIAL', reviewSummary: 'Tool provenance incomplete. private/review.md' },
      });
      if (mode === 'budget') vi.spyOn(runtime.budget, 'reserve').mockReturnValueOnce({
        granted: false, reason: 'PROJECT_BUDGET_EXHAUSTED',
      });
      const order: string[] = [];
      const turns: models.ModelTurnRequest[] = [];
      const summaries: string[] = [];
      const delivered = mode === 'enabled' || mode === 'withdrawn' || mode === 'compact' || mode === 'late-spec';
      const extraRound = mode === 'withdrawn' || mode === 'compact';
      let origin: unknown;
      stream.mockImplementation(async function* (turn) {
        if (turn.instructions.includes('context compactor')) {
          summaries.push(JSON.stringify(turn.input));
          yield completion({ lastCompletedAction: 'Planning' });
          return;
        }
        if (turn.instructions.includes('Breakthrough Explorer in Quick mode')) {
          order.push('explore');
          expect(JSON.stringify(turn)).not.toContain('private/');
          expect(turn).toMatchObject({ model: input.modelId, tools: [], disableRetries: true });
          if (mode === 'revoked') await permit(null);
          yield usage;
          yield completion(recommendation);
          return;
        }
        if (turn.tools?.some(t => t.name === 'plan.propose')) {
          order.push('plan');
          turns.push(structuredClone(turn));
          if (turns.length === 1) {
            const state = await handler.handle({ id: 'state', type: 'EXPLORER_GET_STATE', projectId });
            origin = (state.data as { session?: { origin?: string } })?.session?.origin;
          }
          if (extraRound && turns.length === 1) {
            if (mode === 'withdrawn') await permit(null);
            else yield { ...usage, inputTokens: 1_000_000 };
            yield { ...completion({}), toolCalls: [{
              name: 'documents.list', callId: 'list', parsedArguments: {}, argumentsJson: '{}',
            }] };
            return;
          }
          const args = { proposal: { id: 'follow-up', checklistIds: ['next'], dependencyIds: ['prior'] } };
          const doc = { docRef: '.agent-idea/docs/checklists/next.md', checklistId: 'next', content: 'Verify evidence.' };
          const write = { name: 'documents.write', callId: 'spec', parsedArguments: doc, argumentsJson: JSON.stringify(doc) };
          const plan = { name: 'plan.propose', callId: 'plan', parsedArguments: args, argumentsJson: JSON.stringify(args) };
          yield { ...completion({}), toolCalls: mode !== 'late-spec' ? [write, plan] : turns.length === 1 ? [plan] : [write] };
          return;
        }
        yield completion({});
      });
      await backend.runLiveProjectPipeline(projectId);
      expect(order).toEqual([...(delivered || mode === 'revoked' ? ['explore'] : []), 'plan',
        ...(extraRound || mode === 'late-spec' ? ['plan'] : [])]);
      expect(origin).toBe(delivered ? 'automatic' : undefined);
      expect(turns[0]!.tools?.some(t => t.name === 'explorer.consult')).toBe(mode === 'unrelated');
      expect(JSON.stringify(turns[0]!.input).includes(recommendation.summary)).toBe(delivered);
      if (mode === 'compact') expect(summaries.length).toBeGreaterThan(0);
      expect(summaries.join('')).not.toContain(recommendation.summary);
      if (extraRound) expect(JSON.stringify(turns[1]!.input).includes(recommendation.summary)).toBe(mode === 'compact');
      expect(runtime.getState().milestones.prior?.state).toBe('BLOCKED');
      expect(runtime.getState().checklists.next?.specification?.generation).toBe(1);
      expect(runtime.getState().milestones['follow-up']?.state).toBe('PLANNED');
      const snap = await handler.handle({ id: 'snap', type: 'STATUS_SNAPSHOT', projectId });
      const sessions = (snap.data as { sessions: { events: { title: string }[] }[] }).sessions;
      const events = sessions.flatMap(s => s.events).filter(e => e.title === 'Tool Call: explorer.consult');
      expect(events).toHaveLength(['unrelated', 'disabled'].includes(mode) ? 0 : 1);
      if (events.length) expect(events[0]).toMatchObject({
        detail: { automatic: true, trigger: 'review', focus: 'measurement', ok: delivered },
      });
      expect(JSON.stringify(events)).not.toContain('private/');
      expect(fetch).not.toHaveBeenCalled();
    });

  it.each(['disabled', 'enabled', 'revoked', 'budget'] as const)(
    'limits the Coordinator to a single optional consultation in a real planning loop (%s)', async mode => {
      const { handler, stream, state, permit, backend, runtime, configure } = await fixture();
      expect((await permit(input.modelId)).ok).toBe(false);
      await configure();
      expect((await permit('missing-model')).ok).toBe(false);
      if (mode !== 'disabled') {
        expect(await permit(input.modelId)).toMatchObject({ ok: true, data: { coordinatorModelId: input.modelId } });
      }
      expect(stream).not.toHaveBeenCalled();
      await runtime.commitDurableMutation('seed', 'task', 'CHECKLIST_COMMITTED', 'controller', {
        checklist: { id: 'task', subject: 'Explore a different approach to layout', generation: 1, state: 'NEW', reasonId: 'source' },
      });
      const turns: models.ModelTurnRequest[] = [];
      const { trigger, focus, question, evidence } = input;
      const args = { trigger, focus, question, evidence };
      const call = (callId: string, parsedArguments: object) => ({
        name: 'explorer.consult', callId, parsedArguments, argumentsJson: JSON.stringify(parsedArguments),
      });
      const consults: models.ModelTurnRequest[] = [];
      const summaries: string[] = [];
      let attempted = false;
      stream.mockImplementation(async function* (turn) {
        if (turn.instructions.includes('Breakthrough Explorer in Quick mode')) {
          consults.push(structuredClone(turn));
          if (mode === 'revoked') await permit(null);
          yield usage;
          yield completion(recommendation);
          return;
        }
        if (turn.instructions.includes('context compactor')) {
          summaries.push(JSON.stringify(turn.input));
          yield completion({ lastCompletedAction: 'Planning' });
          return;
        }
        turns.push(structuredClone(turn));
        if (turn.tools?.some(t => t.name === 'plan.propose') && !attempted) {
          attempted = true;
          if (mode === 'budget') vi.spyOn(runtime.budget, 'reserve').mockReturnValueOnce({
            granted: false, reason: 'PROJECT_BUDGET_EXHAUSTED',
          });
          if (mode === 'enabled') yield { ...usage, inputTokens: 1_000_000 };
          yield { ...completion({}), toolCalls: [
            call('inject-model', { ...args, modelId: 'another-model' }),
            call('ask', args), call('duplicate', args),
          ] };
        } else yield completion({});
      });
      await backend.runLiveProjectPipeline(projectId);
      expect(attempted).toBe(true);
      expect(turns[0]!.tools?.some(t => t.name === 'explorer.consult')).toBe(mode !== 'disabled');
      expect(consults).toHaveLength(mode === 'enabled' || mode === 'revoked' ? 1 : 0);
      expect(turns.filter(t => !t.tools?.some(x => x.name === 'plan.propose'))
        .some(t => t.tools?.some(x => x.name === 'explorer.consult'))).toBe(false);
      expect(JSON.stringify(turns[1]?.input).includes(recommendation.summary)).toBe(mode === 'enabled');
      if (mode === 'enabled') {
        expect(consults[0]).toMatchObject({ model: input.modelId, tools: [], toolChoiceNone: true, disableRetries: true });
        expect(summaries.length).toBeGreaterThan(0);
        expect(summaries.join('')).not.toContain(question);
        expect(summaries.join('')).not.toContain(recommendation.summary);
        const snapshot = await handler.handle({ id: 'snap', type: 'STATUS_SNAPSHOT', projectId });
        const sessions = (snapshot.data as { sessions: { events: { title: string }[] }[] }).sessions;
        const events = sessions.flatMap(s => s.events).filter(e => e.title === 'Tool Call: explorer.consult');
        expect(events).toHaveLength(3);
        expect(JSON.stringify(events)).not.toContain(question);
      }
      if (mode === 'revoked') {
        expect((await state()).data).toMatchObject({ running: false });
        expect((await state()).data).not.toHaveProperty('session.result');
      }
      expect(runtime.getState().milestones).toEqual({});
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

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
