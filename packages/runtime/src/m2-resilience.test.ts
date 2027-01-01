import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock, type LiveEvent, type SessionEnvelope } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { OwnershipTransferManager } from './ownership-transfer.js';
import { FakeEffectAdapter, ProjectRuntime } from './index.js';

describe('M2.1 Extended Resilience: Snapshot Compaction & Ownership Cutover', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('compacts journal up to verified snapshot while preserving audit/effect records and tracking metrics', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-idea-m21-'));
    dirs.push(dir);
    const clock = new FakeClock();
    const store = new SqliteStore(join(dir, 'm21.db'));
    const persistence = new PersistenceWorker(store, clock);
    const runtime = new ProjectRuntime(
      'proj-m21',
      'epoch-1',
      clock,
      store,
      persistence,
      new FakeEffectAdapter(),
      {
        applicationMaxTokens: 10000,
        projectMaxTokens: 5000,
        workGroupMaxTokens: 3000,
        executionMaxTokens: 1000,
        controlReservedTokens: 500,
      },
    );

    await runtime.assignScopeOwner('wg-1', 'coord-1');
    await runtime.commitDurableMutation('m-1', 'wg-1', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: { id: 'c1', subject: 'S1', reasonId: 'p1', generation: 1, state: 'EXEC' },
    });

    const snapSeq = runtime.getState().lastJournalSeq;
    // Compaction without snapshot fails
    expect(() => store.compactJournalUpTo('proj-m21', snapSeq)).toThrow(
      'COMPACTION_REQUIRES_VERIFIED_SNAPSHOT',
    );

    runtime.saveSnapshot();
    const compacted = store.compactJournalUpTo('proj-m21', snapSeq);
    expect(compacted.compactedRows).toBeGreaterThanOrEqual(2);
    expect(persistence.getMetrics().durableCount).toBeGreaterThanOrEqual(2);

    const ev: LiveEvent = {
      projectId: 'proj-m21',
      runtimeEpoch: 'epoch-1',
      eventId: 'ev-after',
      liveSeq: 99,
      kind: 'HEARTBEAT',
      durability: 'EPHEMERAL',
      sourceId: 'controller',
      causationIds: [],
      payload: {},
    };
    expect(persistence.enqueue(ev).journalSeq).toBeUndefined();
    store.close();
  });

  it('OwnershipTransferManager: replays (h, c] deduplicated and rejects former owner proposals', () => {
    const otm = new OwnershipTransferManager();
    otm.registerInitialOwner('wg-1', 'coord-old', 1);

    otm.prepareHandoff('ho-1', 'wg-1', 'coord-old', 'coord-new', 10, ['req-1']);
    otm.acknowledgeHandoff('wg-1', 'coord-new');

    const env11: SessionEnvelope = {
      id: 'env-11',
      from: 'exec-1',
      to: 'wg-1',
      recipientSequence: 11,
      generationVector: { c1: 1 },
      kind: 'PROGRESS',
      payload: { pct: 50 },
    };
    const env12: SessionEnvelope = {
      id: 'env-12',
      from: 'exec-1',
      to: 'wg-1',
      recipientSequence: 12,
      generationVector: { c1: 1 },
      kind: 'HANDOFF_RESPONSE',
      payload: { done: true },
    };

    // Duplicate env-12 buffered during handoff
    otm.bufferDuringHandoff('wg-1', env12);

    const { newEpoch, replayEnvelopes } = otm.commitCutover('wg-1', 12, [
      { seq: 10, envelope: { ...env11, id: 'env-10' } }, // <= h, not in (h, c]
      { seq: 11, envelope: env11 },
      { seq: 12, envelope: env12 },
    ]);

    expect(newEpoch).toBe(2);
    expect(replayEnvelopes.map((e) => e.id)).toEqual(['env-11', 'env-12']);
    expect(otm.validateOwnerProposal('wg-1', 'coord-old', 1)).toBe(false);
    expect(otm.validateOwnerProposal('wg-1', 'coord-new', 2)).toBe(true);
  });
});
