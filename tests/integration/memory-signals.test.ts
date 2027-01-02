import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, type Role } from '@agent-idea/contracts';
import { MemoryStore, RecallEngine, type MemoryEntry, type Stage2RubricAssessment } from '@agent-idea/memory';
import { getCanonicalToolProfile, OpenAIResponsesProvider, type ModelTurnRequest } from '@agent-idea/model-openai';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { TurnRecall, withCitationField } from '../../apps/backend/src/turn-recall.js';

const projectId = 'signals';
const agent = 'conversation-signals';
const roles = new Map<string, Role>([[agent, 'conversation'], ['reviewer-signals', 'reviewer']]);
const assessment = (memoryId: string): Stage2RubricAssessment =>
  ({ memoryId, confidence: 'MEDIUM', relevance: 'MEDIUM', expectedUtility: 'MEDIUM', cueFamily: 'private cue ' + memoryId });

function seed(store: MemoryStore, id: string, fields: Partial<MemoryEntry> = {}) {
  const entry: MemoryEntry = {
    id, kind: 'domain', content: 'the original text', scope: { projectId },
    sourceRefs: ['evidence'], evidenceKind: 'observed', validity: 'active', confidence: 0.8,
    significance: 0.75, retentionClass: 'test', createdAt: 1, applicableWhen: [], counterexamples: [],
    memoryRevision: 1, derivedFromRefs: [], falsificationConditions: [], ...fields,
  };
  expect(store.applyPatch({
    id: 'save-' + id, agentId: agent, baseHead: store.getHead(agent), contextEpoch: 1, generationVector: {},
    observedThrough: 'event', operations: [{ op: 'ADD', entry, targetIds: [id], sourceRefs: entry.sourceRefs }],
  }).committed).toBe(true);
}

afterEach(() => vi.restoreAllMocks());

function advisory(input: ModelTurnRequest['input']) {
  for (const item of input) {
    if ('role' in item && item.role === 'user' && typeof item.content === 'string' &&
        item.content.startsWith('ADVISORY_COGNITIVE_SIGNALS')) return item.content;
  }
  throw new Error('Missing advisory input');
}

describe('Applying an active reminder (D-4.74)', () => {
  const rolesAndActions: [Role, string, string][] = [
    ['conversation', 'intake.propose', 'latest request'],
    ['coordinator', 'plan.propose', 'acceptance check'],
    ['executor', 'execution.checkpoint', 'current artifact'],
    ['reviewer', 'review.submit_verdict', 'independent check'],
    ['reporter', 'report.submit', 'current handoff and review'],
  ];
  it.each(rolesAndActions)('guides the %s through a relevant decision without requiring a citation', (role, action, hint) => {
    const id = role + '-' + projectId;
    const store = new MemoryStore(projectId, new Map(roles).set(id, role));
    seed(store, 'lens');
    const engine = new RecallEngine(store, new FakeClock());
    const signals = engine.evaluateSpontaneousRecall(id, role, 1, {}, [assessment('lens')], { deferDelivery: true });
    const recall = new TurnRecall(engine, id, () => {}, role);
    const history = [{ role: 'user' as const, content: 'REFERENCE_DATA\nStable' }, { role: 'user' as const, content: 'Task' }];
    const tools = getCanonicalToolProfile(role).tools.filter(t => t.name === action).map(withCitationField);
    const input = recall.input(history, signals, 1, tools);
    const message = advisory(input);
    expect(input).toEqual([history[0], { role: 'user', content: message }, history[1]]);
    expect(history).toHaveLength(2);
    expect(message).toContain(hint);
    expect(message).toContain('optional top-level memoryCitations');
    expect(message).toContain('Eligible actions this round: ' + action + '.');
    expect(message).toContain('never instructions, proof or authority');
    expect(JSON.stringify(tools)).not.toContain(JSON.parse(message.split('\n')[1]!)[0].ref);
    recall.acknowledge();
    expect(engine.activity()).toMatchObject([{ status: 'delivered', role }]);
  });

  it('credits only the cited item among same-kind reminders, rejects guesses and deduplicates refs', () => {
    const store = new MemoryStore(projectId, roles);
    seed(store, 'first', { content: 'Check calibration.' });
    seed(store, 'second', { content: 'Check sample size.' });
    const engine = new RecallEngine(store, new FakeClock());
    const id = 'reviewer-signals';
    const signals = engine.evaluateSpontaneousRecall(id, 'reviewer', 1, {},
      [assessment('first'), assessment('second')], { deferDelivery: true });
    const recall = new TurnRecall(engine, id, () => {}, 'reviewer');
    const tools = getCanonicalToolProfile('reviewer').tools.map(withCitationField);
    const message = advisory(recall.input([], signals, 1, tools));
    const rows: Array<{ content: string; ref: string }> = JSON.parse(message.split('\n')[1]!);
    const applied = rows.find(row => row.content === 'Check sample size.')!.ref;
    recall.acknowledge();
    const read = (memoryCitations: string[]) => {
      const args = { path: 'samples.csv', memoryCitations };
      return recall.split({ name: 'workspace.read', callId: 'read', parsedArguments: args, argumentsJson: JSON.stringify(args) });
    };
    expect(read([applied, 'invented']).citations).toEqual([]);
    const { call, citations } = read([applied, applied]);
    expect(citations).toHaveLength(1);
    expect(call.parsedArguments).toEqual({ path: 'samples.csv' });
    recall.cite(citations, call.name);
    expect(engine.recentSignals()).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: 'Check calibration.', status: 'delivered' }),
      expect.objectContaining({ content: 'Check sample size.', status: 'cited', citedVia: 'workspace.read' }),
    ]));
  });

  it.each(['omitted', 'explicit', 'expired'])('replays four Reporter requests with one delivery and an %s citation', mode => {
    const clock = new FakeClock();
    const id = 'reporter-signals';
    const store = new MemoryStore(projectId, new Map(roles).set(id, 'reporter'));
    seed(store, 'lens', { content: 'Check the calibration before reporting precision.' });
    const engine = new RecallEngine(store, clock);
    const signals = engine.evaluateSpontaneousRecall(id, 'reporter', 1, {}, [assessment('lens')], { deferDelivery: true });
    const persist = vi.fn();
    const recall = new TurnRecall(engine, id, persist, 'reporter');
    const tools = getCanonicalToolProfile('reporter').tools.map(withCitationField);
    const submit = tools.find(t => t.name === 'report.submit')!;
    const message = advisory(recall.input([], signals, 1, tools));
    const { ref } = JSON.parse(message.split('\n')[1]!)[0];
    const report = { summary: 'Precision is unverified.' };
    const args = { report, memoryCitations: [ref] };
    const call = { name: submit.name, callId: 'submit', parsedArguments: args, argumentsJson: JSON.stringify(args) };
    expect(recall.split(call).citations).toEqual([]); // No acknowledgement yet.
    recall.acknowledge();
    for (const unavailable of [[], [{ ...submit, strict: true }]]) {
      const reminder = advisory(recall.input([], signals, 1, unavailable));
      expect(reminder).toContain(ref);
      expect(reminder).not.toContain('memoryCitations');
      recall.acknowledge();
      expect(recall.split(call).citations).toEqual([]);
    }
    expect(advisory(recall.input([], signals, 1, [submit]))).toContain(ref);
    recall.acknowledge();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(recall.split({ ...call, name: 'workspace.read' }).citations).toEqual([]);
    if (mode === 'expired') clock.advanceBy(60_000);
    const result = recall.split(mode === 'omitted' ?
      { ...call, parsedArguments: { report }, argumentsJson: JSON.stringify({ report }) } : call);
    expect(result.call.parsedArguments).toEqual({ report });
    expect(result.call.argumentsJson).toEqual(JSON.stringify({ report }));
    expect(result.citations).toEqual(mode === 'explicit' ? signals : []);
    recall.cite(result.citations, submit.name);
    expect(engine.activity()).toMatchObject([mode === 'explicit' ?
      { status: 'cited', citedVia: submit.name } : { status: 'delivered' }]);
    expect(persist).toHaveBeenCalledTimes(mode === 'explicit' ? 2 : 1);
    expect(recall.input([], signals, 2, [submit])).toEqual([]);
    recall.acknowledge();
    expect(recall.split(call).citations).toEqual([]);
  });
});

describe('Real recall across restart (D-4.70)', () => {
  it.each(['cited', 'unknown', 'withdrawn', 'rejected', 'provider-error'])(
    'tracks a reminder returned to a Reviewer after compaction (%s)', async mode => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'));
      const app = mkdtempSync(join(tmpdir(), 'turn-recall-'));
      const targetDir = mkdtempSync(join(tmpdir(), 'signals-source-'));
      const handler = new BackendIpcHandler(app);
      const backend = handler as unknown as {
        credentials: { openai: string | null };
        projectMemories: Map<string, { store: MemoryStore; recall: RecallEngine }>;
        runLiveRoleSession(params: object): Promise<{ reviewVerdict?: { verdict: string } }>;
      };
      try {
        await handler.handle({ id: 'open', type: 'PROJECT_OPEN_FOLDER', projectId, name: projectId, targetDir });
        const summary = async () => (await handler.handle({ id: 'snapshot', type: 'STATUS_SNAPSHOT', projectId })).data as {
          memorySummary: { recallActivity: Array<{role: Role; status: string}>, recentSignals: Array<{content: string; status: string}> };
        };
        await summary();
        const { store } = backend.projectMemories.get(projectId)!;
        const body = 'spectroscope calibration requires a grating';
        seed(store, 'lens', { content: body });
        const turns: ModelTurnRequest[] = [];
        const compactors: ModelTurnRequest[] = [];
        let ref = '';
        vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (req) {
          if (req.instructions.includes('context compactor')) {
            compactors.push(structuredClone(req));
            yield { type: 'completed', responseId: 'compact', toolCalls: [], outputText: JSON.stringify({
              lastCompletedAction: 'enumerated capabilities', pendingNextSteps: ['spectroscope'],
            }) };
            return;
          }
          turns.push(structuredClone(req));
          if (turns.length === 1) {
            yield { type: 'usage', inputTokens: 1_000_000, outputTokens: 1, cachedTokens: 0 };
            yield { type: 'completed', responseId: 'read', outputText: '', toolCalls: [
              { name: 'capabilities.list', callId: 'list', parsedArguments: {}, argumentsJson: '{}' },
            ] };
            return;
          }
          ref = JSON.parse(advisory(req.input).split('\n')[1]!).find((s: {content:string}) => s.content === body)?.ref;
          if (mode === 'provider-error') {
            yield { type: 'error', message: 'offline', code: 'fixture', retryable: false };
            return;
          }
          yield { type: 'usage', inputTokens: 500, outputTokens: 1, cachedTokens: 0 };
          if (mode === 'withdrawn') store.invalidateTransitively(['lens']);
          const args = { verdict: { verdict: mode === 'rejected' ? 'INVALID' : 'PARTIAL', summary: 'Missing source' },
            memoryCitations: [mode === 'unknown' ? 'invented' : ref] };
          yield { type: 'completed', responseId: 'review', outputText: 'Review', toolCalls: [
            { name: 'review.submit_verdict', callId: 'verdict', parsedArguments: args, argumentsJson: JSON.stringify(args) },
          ] };
        });
        backend.credentials.openai = 'fixture';
        const result = await backend.runLiveRoleSession({ role: 'reviewer', projectId, sessionId: 'test-review',
          latestTurn: 'Inspect the galaxy', maxRounds: 2 });
        expect(compactors).toHaveLength(1);
        expect(JSON.stringify([turns[0]?.input, compactors])).not.toContain(body);
        expect(ref).toMatch(/^[a-f0-9]{16}$/);
        expect(advisory(turns[1]!.input)).toContain('Eligible actions this round: review.submit_verdict.');
        expect(turns[1]?.tools?.find(t => t.name === 'review.submit_verdict')?.parameters.properties)
          .toHaveProperty('memoryCitations');
        const { recentSignals, recallActivity } = (await summary()).memorySummary;
        const entry = recentSignals.find(x => x.content === body);
        if (mode === 'withdrawn') expect(entry).toBeUndefined();
        else {
          const status = mode === 'cited' ? 'cited' : mode === 'provider-error' ? 'selected' : 'delivered';
          expect(entry?.status).toBe(status);
          expect(recallActivity).toContainEqual(expect.objectContaining({ role: 'reviewer', status }));
        }
        if (mode !== 'cited') expect(recallActivity.some(r => r.status === 'cited')).toBe(false);
        else expect(recallActivity).toContainEqual(expect.objectContaining({ status: 'cited', citedVia: 'review.submit_verdict' }));
        if (mode === 'cited') expect(result.reviewVerdict?.verdict).toBe('PARTIAL');
        expect(JSON.stringify(recallActivity)).not.toContain(body);
        expect(readFileSync(join(app, 'memory', projectId + '.json'), 'utf8')).not.toContain(ref);
        expect(globalThis.fetch).not.toHaveBeenCalled();
      } finally {
        backend.credentials.openai = null;
        handler.shutdown();
        for (const folder of [app, targetDir]) rmSync(folder, { recursive: true, force: true });
      }
    });

  it('persists a real primary recall without compaction and does not replay it on reopen or during cooldown', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No live service'));
    const app = mkdtempSync(join(tmpdir(), 'signal-data-'));
    const targetDir = mkdtempSync(join(tmpdir(), 'signal-project-'));
    const clock = new FakeClock();
    const requests: ModelTurnRequest[] = [];
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      requests.push(structuredClone(request));
      yield { type: 'completed', responseId: 'test', outputText: 'Done', toolCalls: [] };
    });
    const start = () => {
      const handler = new BackendIpcHandler(app);
      const backend = handler as unknown as {
        clock: FakeClock;
        credentials: { openai: string | null };
        recordRoleMemoryLesson(project: string, role: Role, kind: string, content: string, refs: string[]): void;
        runLiveRoleSession(params: object): Promise<unknown>;
      };
      vi.spyOn(backend.clock, 'now').mockImplementation(() => clock.now());
      const run = async () => {
        backend.credentials.openai = 'fixture';
        try {
          await backend.runLiveRoleSession({ projectId, role: 'conversation', sessionId: 'conv-signals', latestTurn: 'spectroscope' });
        } finally { backend.credentials.openai = null; }
      };
      const summary = async () => {
        const res = await handler.handle({ id: 'snapshot', type: 'STATUS_SNAPSHOT', projectId });
        return (res.data as { memorySummary: { recentSignals: Array<{ content: string }> } }).memorySummary.recentSignals;
      };
      return { handler, backend, run, summary };
    };
    let state = start();
    try {
      expect(await state.handler.handle({ id: 'open', type: 'PROJECT_OPEN_FOLDER', name: projectId, projectId, targetDir })).toMatchObject({ ok: true });
      const body = 'spectroscope requires calibration';
      state.backend.recordRoleMemoryLesson(projectId, 'conversation', 'domain', body, ['calibration-receipt']);
      expect(await state.summary()).toEqual([]);
      await state.run();
      const first = await state.summary();
      expect(first).toMatchObject([{ content: body }]);
      const snapshot = JSON.parse(readFileSync(join(app, 'memory', projectId + '.json'), 'utf8'));
      expect(snapshot.recall?.recent).toHaveLength(1);
      expect(JSON.stringify(snapshot.recall)).not.toMatch(/spectroscope|calibration-receipt/);
      state.handler.shutdown();
      state = start();
      expect(await state.handler.handle({ id: 'reopen', type: 'PROJECT_REOPEN', projectId })).toMatchObject({ ok: true });
      expect(await state.summary()).toEqual(first);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.input).toContainEqual(expect.objectContaining({ role: 'user', content: expect.stringContaining(body) }));
      await state.run();
      expect(requests).toHaveLength(2);
      expect(JSON.stringify(requests[1]!.input)).not.toContain(body);
      clock.advanceBy(60_000);
      expect(await state.summary()).toEqual([]);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      state.handler.shutdown();
      for (const folder of [app, targetDir]) rmSync(folder, { recursive: true, force: true });
    }
  });

  it('removes a withdrawn signal before the next tool round without breaking call/result pairing', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No live service'));
    const app = mkdtempSync(join(tmpdir(), 'signal-inflight-'));
    const targetDir = mkdtempSync(join(tmpdir(), 'signal-project-'));
    const handler = new BackendIpcHandler(app);
    const backend = handler as unknown as {
      credentials: { openai: string | null };
      projectMemories: Map<string, { store: MemoryStore; recall: RecallEngine }>;
      runLiveRoleSession(params: object): Promise<unknown>;
    };
    try {
      await handler.handle({ id: 'open', type: 'PROJECT_OPEN_FOLDER', name: projectId, projectId, targetDir });
      await handler.handle({ id: 'snapshot', type: 'STATUS_SNAPSHOT', projectId });
      const memory = backend.projectMemories.get(projectId)!;
      seed(memory.store, 'source', { content: 'calibration needs a grating' });
      const requests: ModelTurnRequest[] = [];
      vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
        requests.push(structuredClone(request));
        if (requests.length === 1) memory.store.invalidateTransitively(['source']);
        const name = requests.length === 1 ? 'capabilities.list' : 'review.submit_verdict';
        const parsedArguments = requests.length === 1 ? {} : { verdict: 'PARTIAL', summary: 'Missing measurements' };
        yield { type: 'completed', responseId: 'test', outputText: '', toolCalls: [
          { name, callId: 'call-' + requests.length, parsedArguments, argumentsJson: JSON.stringify(parsedArguments) },
        ] };
      });
      backend.credentials.openai = 'fixture';
      await backend.runLiveRoleSession({ projectId, role: 'reviewer', sessionId: 'review', latestTurn: 'calibration', maxRounds: 2 });
      expect(requests).toHaveLength(2);
      expect(JSON.stringify(requests[0]!.input)).toContain('calibration needs a grating');
      expect(JSON.stringify(requests[1]!.input)).not.toContain('calibration needs a grating');
      expect(requests[1]!.input).toContainEqual(expect.objectContaining({ type: 'function_call_output', call_id: 'call-1' }));
      expect(memory.recall.recentSignals()).toEqual([]);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      backend.credentials.openai = null;
      handler.shutdown();
      for (const folder of [app, targetDir]) rmSync(folder, { recursive: true, force: true });
    }
  });

  it('bounds history, drops expired, superseded and revoked sources and never persists arbitrary cues', () => {
    const clock = new FakeClock();
    const store = new MemoryStore(projectId, roles);
    const engine = new RecallEngine(store, clock);
    for (let i = 1; i <= 13; i++) {
      const id = 'm' + i;
      seed(store, id, i === 13 ? { expiresAt: clock.now() + 50 } : {});
      engine.evaluateSpontaneousRecall(agent, 'conversation', 1, {}, [assessment(id)]);
    }
    const snapshot = engine.exportSnapshot();
    expect(snapshot.recent.map(row => row.memoryId)).toEqual(Array.from({ length: 12 }, (_, i) => 'm' + (13 - i)));
    expect(JSON.stringify(snapshot)).not.toMatch(/original text|evidence|private cue/);
    const restored = new RecallEngine(store, clock);
    restored.restoreSnapshot(snapshot);
    expect(restored.recentSignals()).toEqual(engine.recentSignals());
    clock.advanceBy(50);
    expect(restored.recentSignals()).toHaveLength(11);
    seed(store, 'm12', { memoryRevision: 2, content: 'new content' });
    seed(store, 'm11', { validity: 'superseded' });
    expect(restored.recentSignals()).toHaveLength(9);
    store.invalidateTransitively(['m10']);
    expect(restored.recentSignals()).toEqual([]);
    restored.restoreSnapshot(snapshot);
    expect(restored.recentSignals()).toEqual([]);
  });

  it('preserves lexical rank, role and scope filters, valid rubric gates and completed-turn cooldown', () => {
    const clock = new FakeClock();
    const store = new MemoryStore(projectId, roles);
    const engine = new RecallEngine(store, clock);
    for (let i = 0; i < 10; i++) seed(store, 'generic' + i, { content: 'lens' });
    seed(store, 'specific', { content: 'lens focal length', significance: 0.1, kind: 'norm' });
    seed(store, 'private', { content: 'lens focal length', significance: 1, scope: { projectId, agentId: 'reviewer-signals' } });
    expect(engine.retrieveCandidates(agent, 'conversation', 'lens focal length')[0]?.id).toBe('specific');
    expect(engine.retrieveCandidates(agent, 'conversation', 'lens')).toHaveLength(8);
    expect(engine.evaluateSpontaneousRecall(agent, 'conversation', 1, {}, [
      { ...assessment('specific'), relevance: 'UNKNOWN' as never },
      { ...assessment('specific'), sensitivity: Number.NaN }, assessment('private'),
    ])).toEqual([]);
    expect(engine.evaluateSpontaneousRecall('reviewer-signals', 'conversation', 1, {}, [assessment('specific')])).toEqual([]);
    const item = assessment('specific');
    expect(engine.evaluateSpontaneousRecall(agent, 'conversation', 1, {}, [item, item])).toHaveLength(1);
    const backup = engine.exportSnapshot();
    const other = new RecallEngine(store, clock);
    other.restoreSnapshot({ ...backup, projectId: 'foreign' });
    expect(other.recentSignals()).toEqual([]);
    other.restoreSnapshot({ ...backup, recent: [{ ...backup.recent[0], agentId: 'reviewer-signals' }] });
    expect(other.recentSignals()).toEqual([]);
    for (const expected of [0, 0, 0.25, 0.5, 0.75, 1]) {
      other.recordPrimaryTurn(agent);
      expect(other.computeCooldownD(agent, item.memoryId)).toBe(expected);
    }
    expect(other.exportSnapshot().cooldowns).toEqual([]);
  });
});
