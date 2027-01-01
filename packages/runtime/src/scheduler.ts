import type { Clock, MilestoneRecord, TimerHandle } from '@agent-idea/contracts';

export interface AdaptiveDebounceOptions {
  initialQuietMs?: number; // default 1000 ms
  burstExtensionMs?: number; // default 4000 ms
  typingExpiryMs?: number; // default 3000 ms
  hardDeadlineMs?: number; // default 15000 ms
}

export class AdaptiveDebounce {
  private readonly initialQuietMs: number;
  private readonly burstExtensionMs: number;
  private readonly typingExpiryMs: number;
  private readonly hardDeadlineMs: number;

  private batchStartMono: number | null = null;
  private timer: TimerHandle | undefined;
  private typingTimer: TimerHandle | undefined;
  private isTyping = false;
  private pendingBatch: string[] = [];

  constructor(
    private readonly clock: Clock,
    private readonly onFlush: (items: string[]) => void,
    options: AdaptiveDebounceOptions = {},
  ) {
    this.initialQuietMs = options.initialQuietMs ?? 1000;
    this.burstExtensionMs = options.burstExtensionMs ?? 4000;
    this.typingExpiryMs = options.typingExpiryMs ?? 3000;
    this.hardDeadlineMs = options.hardDeadlineMs ?? 15000;
  }

  enqueue(itemId: string, options: { urgent?: boolean; dispatchNow?: boolean } = {}): void {
    this.pendingBatch.push(itemId);

    if (options.urgent || options.dispatchNow) {
      this.flushNow();
      return;
    }

    const now = this.clock.monotonicNow();
    if (this.batchStartMono === null) {
      this.batchStartMono = now;
      this.scheduleFlush(this.initialQuietMs);
      return;
    }

    // Burst: extend quiet window up to hard deadline
    const elapsed = now - this.batchStartMono;
    const remainingToHard = Math.max(0, this.hardDeadlineMs - elapsed);
    const delay = Math.min(this.burstExtensionMs, remainingToHard);
    this.scheduleFlush(delay);
  }

  signalTyping(): void {
    this.isTyping = true;
    if (this.typingTimer) {
      this.clock.clearTimeout(this.typingTimer);
    }
    this.typingTimer = this.clock.setTimeout(() => {
      this.isTyping = false;
      this.typingTimer = undefined;
    }, this.typingExpiryMs);

    if (this.batchStartMono !== null && this.pendingBatch.length > 0) {
      const elapsed = this.clock.monotonicNow() - this.batchStartMono;
      const remainingToHard = Math.max(0, this.hardDeadlineMs - elapsed);
      const delay = Math.min(this.burstExtensionMs, remainingToHard);
      this.scheduleFlush(delay);
    }
  }

  isTypingActive(): boolean {
    return this.isTyping;
  }

  flushNow(): void {
    if (this.timer) {
      this.clock.clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.pendingBatch.length === 0) {
      this.batchStartMono = null;
      return;
    }
    const batch = [...this.pendingBatch];
    this.pendingBatch = [];
    this.batchStartMono = null;
    this.onFlush(batch);
  }

  private scheduleFlush(delayMs: number): void {
    if (this.timer) {
      this.clock.clearTimeout(this.timer);
    }
    if (delayMs <= 0) {
      this.flushNow();
      return;
    }
    this.timer = this.clock.setTimeout(() => {
      this.timer = undefined;
      this.flushNow();
    }, delayMs);
  }
}

export class DagScheduler {
  private milestones = new Map<string, MilestoneRecord>();
  private dependents = new Map<string, Set<string>>();

  loadMilestones(records: MilestoneRecord[]): { valid: boolean; reason?: string } {
    // Validate DAG has no cycles before activation
    const map = new Map<string, MilestoneRecord>();
    for (const r of records) {
      map.set(r.id, { ...r });
    }

    const state = new Map<string, 'visiting' | 'visited'>();
    const hasCycle = (id: string): boolean => {
      const s = state.get(id);
      if (s === 'visiting') return true;
      if (s === 'visited') return false;
      state.set(id, 'visiting');
      const node = map.get(id);
      if (node) {
        for (const dep of node.dependencyIds) {
          if (hasCycle(dep)) return true;
        }
      }
      state.set(id, 'visited');
      return false;
    };

    for (const id of map.keys()) {
      if (hasCycle(id)) {
        return { valid: false, reason: 'MILESTONE_DAG_CYCLE_DETECTED' };
      }
    }

    this.milestones.clear();
    this.dependents.clear();
    for (const r of map.values()) {
      this.milestones.set(r.id, r);
      for (const dep of r.dependencyIds) {
        let set = this.dependents.get(dep);
        if (!set) {
          set = new Set();
          this.dependents.set(dep, set);
        }
        set.add(r.id);
      }
    }

    this.recomputeReady();
    return { valid: true };
  }

  recomputeReady(): string[] {
    const newlyReady: string[] = [];
    for (const m of this.milestones.values()) {
      if (m.state !== 'PLANNED') continue;
      const allDepsSucceeded = m.dependencyIds.every(
        (depId) => this.milestones.get(depId)?.state === 'SUCCEEDED',
      );
      if (allDepsSucceeded) {
        m.state = 'READY';
        newlyReady.push(m.id);
      }
    }
    return newlyReady;
  }

  getReadyMilestones(): MilestoneRecord[] {
    return [...this.milestones.values()].filter((m) => m.state === 'READY');
  }

  getMilestone(id: string): MilestoneRecord | undefined {
    return this.milestones.get(id);
  }

  setMilestoneState(id: string, state: MilestoneRecord['state']): void {
    const m = this.milestones.get(id);
    if (!m) return;
    m.state = state;
    if (state === 'SUCCEEDED') {
      this.recomputeReady();
    }
  }
}
