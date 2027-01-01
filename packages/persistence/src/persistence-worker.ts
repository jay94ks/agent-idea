import type { Clock, LiveEvent, TimerHandle } from '@agent-idea/contracts';
import type { JournalRow, SqliteStore } from './sqlite-store.js';

export interface PersistenceWorkerOptions {
  maxQueueSize?: number;
  reservedDurableControlSlots?: number;
  batchSize?: number;
  maxBatchAgeMs?: number;
}

export interface EnqueueResult {
  admitted: boolean;
  journalSeq?: number;
  reason?: string;
}

export interface FaultInjectionOptions {
  failNextCommits?: number;
  dropNextAcks?: number;
  paused?: boolean;
}

export class PersistenceWorker {
  private readonly maxQueueSize: number;
  private readonly reservedSlots: number;
  private readonly batchSize: number;
  private readonly maxBatchAgeMs: number;

  private nextJournalSeq: number;
  private highestContiguousAckedSeq: number;
  private durableCount = 0;
  private journaledCount = 0;
  private backpressureCount = 0;
  private queue: JournalRow[] = [];
  private flushTimer: TimerHandle | undefined;
  private waiters = new Map<number, Array<{ resolve: () => void; reject: (err: Error) => void }>>();

  private faults: FaultInjectionOptions = {
    failNextCommits: 0,
    dropNextAcks: 0,
    paused: false,
  };

  constructor(
    private readonly store: SqliteStore,
    private readonly clock: Clock,
    options: PersistenceWorkerOptions = {},
  ) {
    this.maxQueueSize = options.maxQueueSize ?? 1024;
    this.reservedSlots = options.reservedDurableControlSlots ?? 128;
    this.batchSize = options.batchSize ?? 64;
    this.maxBatchAgeMs = options.maxBatchAgeMs ?? 20;

    const persistedMax = this.store.getHighestJournalSeq();
    this.nextJournalSeq = persistedMax + 1;
    this.highestContiguousAckedSeq = persistedMax;
  }

  setFaults(faults: Partial<FaultInjectionOptions>): void {
    this.faults = { ...this.faults, ...faults };
    if (faults.paused === false) {
      this.flush();
    }
  }

  enqueue(event: LiveEvent, isControl = false): EnqueueResult {
    if (event.durability === 'EPHEMERAL') {
      return { admitted: true };
    }

    const isPrivileged = event.durability === 'DURABLE' || isControl;
    const normalLimit = this.maxQueueSize - this.reservedSlots;

    if (!isPrivileged && this.queue.length >= normalLimit) {
      this.backpressureCount += 1;
      return {
        admitted: false,
        reason: 'JOURNAL_BACKPRESSURE_NORMAL_FULL',
      };
    }

    if (this.queue.length >= this.maxQueueSize) {
      this.backpressureCount += 1;
      return {
        admitted: false,
        reason: 'JOURNAL_BACKPRESSURE_HARD_FULL',
      };
    }

    if (event.durability === 'DURABLE') this.durableCount += 1;
    else this.journaledCount += 1;

    const seq = this.nextJournalSeq++;
    const stampedEvent: LiveEvent = { ...event, journalSeq: seq };
    this.queue.push({
      journalSeq: seq,
      event: stampedEvent,
      createdAt: this.clock.now(),
    });

    if (event.durability === 'DURABLE' || isControl || this.queue.length >= this.batchSize) {
      this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = this.clock.setTimeout(() => {
        this.flushTimer = undefined;
        this.flush();
      }, this.maxBatchAgeMs);
    }

    return { admitted: true, journalSeq: seq };
  }

  awaitCommit(journalSeq: number, timeoutMs = 1000): Promise<void> {
    if (journalSeq <= this.highestContiguousAckedSeq) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      let timer: TimerHandle | undefined;
      const entry = {
        resolve: () => {
          if (timer) this.clock.clearTimeout(timer);
          resolve();
        },
        reject: (err: Error) => {
          if (timer) this.clock.clearTimeout(timer);
          reject(err);
        },
      };
      const list = this.waiters.get(journalSeq) ?? [];
      list.push(entry);
      this.waiters.set(journalSeq, list);

      if (timeoutMs > 0) {
        timer = this.clock.setTimeout(() => {
          const cur = this.waiters.get(journalSeq);
          if (cur) {
            const idx = cur.indexOf(entry);
            if (idx >= 0) cur.splice(idx, 1);
            if (cur.length === 0) this.waiters.delete(journalSeq);
          }
          reject(new Error(`COMMIT_ACK_TIMEOUT:${journalSeq}`));
        }, timeoutMs);
      }
    });
  }

  flush(): number {
    if (this.flushTimer) {
      this.clock.clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }

    if (this.faults.paused || this.queue.length === 0) {
      return this.highestContiguousAckedSeq;
    }

    while (this.queue.length > 0) {
      const batch = this.queue.slice(0, this.batchSize);

      if ((this.faults.failNextCommits ?? 0) > 0) {
        this.faults.failNextCommits!--;
        // Retain queue items on commit failure so retry/recovery can reconcile
        throw new Error('Injected SQLite commit failure');
      }

      const committedSeq = this.store.appendJournalBatch(batch);
      this.queue.splice(0, batch.length);

      if ((this.faults.dropNextAcks ?? 0) > 0) {
        this.faults.dropNextAcks!--;
        // Data is committed in SQLite, but ACK is lost! Do not advance highestContiguousAckedSeq.
        continue;
      }

      if (committedSeq > this.highestContiguousAckedSeq) {
        this.highestContiguousAckedSeq = committedSeq;
        this.resolveWaitersUpTo(committedSeq);
      }
    }

    return this.highestContiguousAckedSeq;
  }

  getHighestContiguousAckedSeq(): number {
    return this.highestContiguousAckedSeq;
  }

  getQueueDepth(): number {
    return this.queue.length;
  }

  getMetrics(): {
    queueDepth: number;
    highestContiguousAckedSeq: number;
    durableCount: number;
    journaledCount: number;
    backpressureCount: number;
  } {
    return {
      queueDepth: this.queue.length,
      highestContiguousAckedSeq: this.highestContiguousAckedSeq,
      durableCount: this.durableCount,
      journaledCount: this.journaledCount,
      backpressureCount: this.backpressureCount,
    };
  }

  private resolveWaitersUpTo(seq: number): void {
    for (const [targetSeq, callbacks] of [...this.waiters.entries()]) {
      if (targetSeq <= seq) {
        this.waiters.delete(targetSeq);
        for (const cb of callbacks) {
          cb.resolve();
        }
      }
    }
  }
}
