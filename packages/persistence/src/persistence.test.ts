import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock, type LiveEvent } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from './index.js';

function makeEvent(
  id: string,
  durability: LiveEvent['durability'],
  kind = 'TEST_EVENT',
): LiveEvent {
  return {
    projectId: 'proj-1',
    runtimeEpoch: 'epoch-1',
    eventId: id,
    liveSeq: 1,
    kind,
    durability,
    sourceId: 'controller',
    causationIds: [],
    payload: { id },
  };
}

describe('PersistenceWorker & SqliteStore (INV-03)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  function createTempDb(): string {
    const dir = mkdtempSync(join(tmpdir(), 'agent-idea-db-'));
    dirs.push(dir);
    return join(dir, 'test.db');
  }

  it('never assigns journalSeq to EPHEMERAL events and flushes DURABLE immediately', async () => {
    const clock = new FakeClock();
    const store = new SqliteStore(createTempDb());
    const worker = new PersistenceWorker(store, clock, {
      batchSize: 64,
      maxBatchAgeMs: 20,
    });

    const eph = worker.enqueue(makeEvent('e1', 'EPHEMERAL'));
    expect(eph.admitted).toBe(true);
    expect(eph.journalSeq).toBeUndefined();

    const jour = worker.enqueue(makeEvent('j1', 'JOURNALED'));
    expect(jour.admitted).toBe(true);
    expect(jour.journalSeq).toBe(1);
    expect(worker.getHighestContiguousAckedSeq()).toBe(0);

    // DURABLE flushes immediately, committing contiguous prefix (1 and 2)
    const dur = worker.enqueue(makeEvent('d1', 'DURABLE'));
    expect(dur.admitted).toBe(true);
    expect(dur.journalSeq).toBe(2);
    await worker.awaitCommit(2);
    expect(worker.getHighestContiguousAckedSeq()).toBe(2);

    const tail = store.readJournalTail('proj-1', 0);
    expect(tail.map((r) => r.event.eventId)).toEqual(['j1', 'd1']);
    store.close();
  });

  it('applies backpressure to JOURNALED traffic while preserving reserved DURABLE/CONTROL slots', () => {
    const clock = new FakeClock();
    const store = new SqliteStore(createTempDb());
    const worker = new PersistenceWorker(store, clock, {
      maxQueueSize: 10,
      reservedDurableControlSlots: 4,
      batchSize: 64,
      maxBatchAgeMs: 1000,
    });
    worker.setFaults({ paused: true });

    // Normal capacity = 10 - 4 = 6
    for (let i = 1; i <= 6; i++) {
      expect(worker.enqueue(makeEvent(`j-${i}`, 'JOURNALED')).admitted).toBe(true);
    }
    const rejected = worker.enqueue(makeEvent('j-7', 'JOURNALED'));
    expect(rejected.admitted).toBe(false);
    expect(rejected.reason).toBe('JOURNAL_BACKPRESSURE_NORMAL_FULL');

    // Control & DURABLE still admitted into reserved slots
    expect(worker.enqueue(makeEvent('c-1', 'DURABLE', 'SAFETY_STOPPED'), true).admitted).toBe(true);
    store.close();
  });

  it('handles ACK loss without losing committed SQLite records', () => {
    const clock = new FakeClock();
    const dbPath = createTempDb();
    const store = new SqliteStore(dbPath);
    const worker = new PersistenceWorker(store, clock);

    worker.setFaults({ dropNextAcks: 1 });
    const res = worker.enqueue(makeEvent('d-ack-lost', 'DURABLE'));
    expect(res.admitted).toBe(true);
    expect(res.journalSeq).toBe(1);
    // ACK was dropped so highestContiguousAckedSeq stayed 0
    expect(worker.getHighestContiguousAckedSeq()).toBe(0);

    // But SQLite actually committed it
    expect(store.getHighestJournalSeq('proj-1')).toBe(1);
    store.close();
  });
});
