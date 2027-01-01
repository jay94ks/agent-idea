export interface TimerHandle {
  readonly id: number;
}

export interface Clock {
  now(): number;
  monotonicNow(): number;
  setTimeout(fn: () => void, delayMs: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export class RealClock implements Clock {
  private nextId = 1;
  private timers = new Map<number, ReturnType<typeof globalThis.setTimeout>>();

  now(): number {
    return Date.now();
  }

  monotonicNow(): number {
    return performance.now();
  }

  setTimeout(fn: () => void, delayMs: number): TimerHandle {
    const id = this.nextId++;
    const t = globalThis.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, delayMs);
    this.timers.set(id, t);
    return { id };
  }

  clearTimeout(handle: TimerHandle): void {
    const t = this.timers.get(handle.id);
    if (t !== undefined) {
      globalThis.clearTimeout(t);
      this.timers.delete(handle.id);
    }
  }
}

interface ScheduledTask {
  id: number;
  runAt: number;
  fn: () => void;
}

export class FakeClock implements Clock {
  private wallMs: number;
  private monoMs: number;
  private nextId = 1;
  private tasks: ScheduledTask[] = [];

  constructor(initialWallMs = 1_700_000_000_000, initialMonoMs = 0) {
    this.wallMs = initialWallMs;
    this.monoMs = initialMonoMs;
  }

  now(): number {
    return this.wallMs;
  }

  monotonicNow(): number {
    return this.monoMs;
  }

  setTimeout(fn: () => void, delayMs: number): TimerHandle {
    const id = this.nextId++;
    const runAt = this.monoMs + Math.max(0, delayMs);
    this.tasks.push({ id, runAt, fn });
    this.tasks.sort((a, b) => a.runAt - b.runAt || a.id - b.id);
    return { id };
  }

  clearTimeout(handle: TimerHandle): void {
    this.tasks = this.tasks.filter((t) => t.id !== handle.id);
  }

  advanceBy(ms: number): void {
    if (ms < 0) throw new Error('FakeClock cannot advance backwards');
    const target = this.monoMs + ms;
    while (this.tasks.length > 0 && this.tasks[0]!.runAt <= target) {
      const next = this.tasks.shift()!;
      const delta = next.runAt - this.monoMs;
      this.monoMs = next.runAt;
      this.wallMs += delta;
      next.fn();
    }
    const remaining = target - this.monoMs;
    this.monoMs = target;
    this.wallMs += remaining;
  }

  setWallClock(wallMs: number): void {
    this.wallMs = wallMs;
  }

  pendingTimerCount(): number {
    return this.tasks.length;
  }
}
