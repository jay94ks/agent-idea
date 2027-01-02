import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock, type Role } from '@agent-idea/contracts';
import { MemoryStore, RecallEngine } from '@agent-idea/memory';
import { OpenAIResponsesProvider } from '@agent-idea/model-openai';
import { compactSessionContext, type CompactSessionParams } from '../../apps/backend/src/session-compactor.js';

afterEach(() => { vi.restoreAllMocks(); });

function fixture(signal?: AbortSignal): CompactSessionParams {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
  const clock = new FakeClock(100);
  const memoryStore = new MemoryStore('study', new Map<string, Role>([['executor-study', 'executor']]));
  return {
    projectId: 'study', sessionId: 's1', role: 'executor', modelId: 'gpt-5', currentContextEpoch: 1,
    inputHistory: [{ role: 'user', content: 'Current assignment' }], instructions: 'Fixture', tools: [],
    workingDigest: [], observedInputTokens: 100, triggerReason: 'auto-threshold',
    statusProjection: {
      projectId: 'study', runtimeEpoch: 'e1', asOfSeq: 1, asOfTime: clock.now(), pendingMutationsCount: 0,
      activeChecklists: [], activeMilestones: [], activeBlockers: [], touchedFilesSummary: [], stale: false,
    },
    memoryStore, recallEngine: new RecallEngine(memoryStore, clock), clock, openAiApiKey: 'fixture-no-network', signal,
  };
}

describe('Stop during role compaction', () => {
  it('rejects a pre-aborted turn before starting the summarizer or committing fallback lessons', async () => {
    const stop = new AbortController();
    stop.abort();
    const params = fixture(stop.signal);
    const run = vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* () {});
    expect(await compactSessionContext(params)).toEqual({ compacted: false, reason: 'ABORTED' });
    expect(run).not.toHaveBeenCalled();
    expect(params.memoryStore.listEntries('executor')).toEqual([]);
  });

  it.each(['auto-threshold', 'turn-boundary'] as const)('releases %s on Stop and ignores late completion', async triggerReason => {
    const stop = new AbortController();
    const params = fixture(stop.signal);
    const patch = vi.spyOn(params.memoryStore, 'applyPatch');
    const recall = vi.spyOn(params.recallEngine, 'retrieveCandidates');
    let resume!: () => void;
    const late = new Promise<void>(resolve => { resume = resolve; });
    let closed = false;
    const run = vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* () {
      try {
        await late;
        yield { type: 'completed' as const, responseId: 'mock', toolCalls: [],
          outputText: JSON.stringify({ lastCompletedAction: 'Late lesson' }) };
      } finally {
        closed = true;
      }
    });
    const pending = compactSessionContext({ ...params, triggerReason });
    stop.abort();
    const beforeRelease = await Promise.race([pending, new Promise<null>(resolve => setImmediate(() => resolve(null)))]);
    resume();
    await pending;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(run.mock.calls[0]?.[1]).toBe(stop.signal);
    expect(beforeRelease).toEqual({ compacted: false, reason: 'ABORTED' });
    expect(closed).toBe(true);
    expect(patch).not.toHaveBeenCalled();
    expect(recall).not.toHaveBeenCalled();
    expect(params.memoryStore.listEntries('executor')).toEqual([]);
  });

  it('preserves deterministic fallback for an ordinary provider failure and removes the Stop listener', async () => {
    const stop = new AbortController();
    const params = fixture(stop.signal);
    const remove = vi.spyOn(stop.signal, 'removeEventListener');
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* () {
      yield { type: 'error' as const, code: 'FIXTURE', message: 'Unavailable', retryable: false };
    });
    expect(await compactSessionContext(params)).toMatchObject({
      compacted: true, nextContextEpoch: 2, summary: { lastCompletedAction: 'user: Current assignment', lessonsCommitted: 1 },
    });
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(params.memoryStore.listEntries('executor')).toHaveLength(1);
  });
});
