import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, type Role } from '@agent-idea/contracts';
import { MemoryStore, RecallEngine, type MemoryEntry, type Stage2RubricAssessment } from '@agent-idea/memory';
import { OpenAIResponsesProvider, type ModelTurnRequest } from '@agent-idea/model-openai';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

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

describe('Real recall across restart (D-4.70)', () => {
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
      expect(other.computeCooldownD(agent, item.cueFamily)).toBe(expected);
    }
    expect(other.exportSnapshot().cooldowns).toEqual([]);
  });
});
