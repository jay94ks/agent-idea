import type { BudgetLimits, BudgetReservation, Clock } from '@agent-idea/contracts';
import type { SqliteStore } from '@agent-idea/persistence';

export interface ReserveBudgetRequest {
  reservationId: string;
  projectId: string;
  workGroupId?: string;
  executionId?: string;
  lane: 'WORK' | 'CONTROL';
  tokens: number;
}

export interface ReserveBudgetResult {
  granted: boolean;
  reservation?: BudgetReservation;
  reason?: string;
}

export class HierarchicalBudgetAllocator {
  private reservations = new Map<string, BudgetReservation>();
  private limits: BudgetLimits;

  constructor(
    limits: BudgetLimits,
    private readonly clock: Clock,
    private readonly store?: SqliteStore,
  ) {
    this.limits = { ...limits };
  }

  restoreFromStore(projectId: string): void {
    if (!this.store) return;
    for (const r of this.store.loadBudgetReservations(projectId)) {
      this.reservations.set(r.reservationId, r);
    }
  }

  hasReservation(id: string): boolean {
    return this.reservations.has(id);
  }

  reserve(req: ReserveBudgetRequest): ReserveBudgetResult {
    if (req.tokens <= 0 || !Number.isFinite(req.tokens)) {
      return { granted: false, reason: 'INVALID_TOKEN_AMOUNT' };
    }

    const existing = this.reservations.get(req.reservationId);
    if (existing) {
      return { granted: true, reservation: existing };
    }

    if (req.lane === 'CONTROL') {
      const controlUsed = this.sumActiveOrSettled(
        (r) => r.projectId === req.projectId && r.lane === 'CONTROL',
      );
      if (controlUsed + req.tokens > this.limits.controlReservedTokens) {
        return { granted: false, reason: 'CONTROL_ALLOWANCE_EXHAUSTED' };
      }
      const res: BudgetReservation = {
        reservationId: req.reservationId,
        projectId: req.projectId,
        workGroupId: req.workGroupId,
        executionId: req.executionId,
        lane: 'CONTROL',
        reservedTokens: req.tokens,
        status: 'RESERVED',
        createdAt: this.clock.now(),
      };
      this.reservations.set(res.reservationId, res);
      this.store?.saveBudgetReservation(res);
      return { granted: true, reservation: res };
    }

    // WORK lane: check all ancestors atomically (application -> project -> workGroup -> execution)
    const appUsed = this.sumActiveOrSettled((r) => r.lane === 'WORK');
    if (appUsed + req.tokens > this.limits.applicationMaxTokens) {
      return { granted: false, reason: 'APPLICATION_BUDGET_EXHAUSTED' };
    }

    const projectUsed = this.sumActiveOrSettled(
      (r) => r.lane === 'WORK' && r.projectId === req.projectId,
    );
    if (projectUsed + req.tokens > this.limits.projectMaxTokens) {
      return { granted: false, reason: 'PROJECT_BUDGET_EXHAUSTED' };
    }

    if (req.workGroupId) {
      const wgUsed = this.sumActiveOrSettled(
        (r) => r.lane === 'WORK' && r.projectId === req.projectId && r.workGroupId === req.workGroupId,
      );
      if (wgUsed + req.tokens > this.limits.workGroupMaxTokens) {
        return { granted: false, reason: 'WORK_GROUP_BUDGET_EXHAUSTED' };
      }
    }

    if (req.executionId) {
      const execUsed = this.sumActiveOrSettled(
        (r) => r.lane === 'WORK' && r.projectId === req.projectId && r.executionId === req.executionId,
      );
      if (execUsed + req.tokens > this.limits.executionMaxTokens) {
        return { granted: false, reason: 'EXECUTION_BUDGET_EXHAUSTED' };
      }
    }

    const res: BudgetReservation = {
      reservationId: req.reservationId,
      projectId: req.projectId,
      workGroupId: req.workGroupId,
      executionId: req.executionId,
      lane: 'WORK',
      reservedTokens: req.tokens,
      status: 'RESERVED',
      createdAt: this.clock.now(),
    };
    this.reservations.set(res.reservationId, res);
    this.store?.saveBudgetReservation(res);
    return { granted: true, reservation: res };
  }

  settle(reservationId: string, actualTokens: number | undefined, knownOutcome: boolean): void {
    const res = this.reservations.get(reservationId);
    if (!res || res.status === 'SETTLED') return;

    if (!knownOutcome || actualTokens === undefined) {
      // Unknown outcomes retain the conservative reservation until reconciled
      res.status = 'UNKNOWN';
      this.store?.saveBudgetReservation(res);
      return;
    }

    res.actualTokens = Math.max(0, actualTokens);
    res.status = 'SETTLED';
    res.settledAt = this.clock.now();
    this.store?.saveBudgetReservation(res);
  }

  getUsedTokens(projectId: string, lane: 'WORK' | 'CONTROL' = 'WORK'): number {
    return this.sumActiveOrSettled((r) => r.projectId === projectId && r.lane === lane);
  }

  private sumActiveOrSettled(predicate: (r: BudgetReservation) => boolean): number {
    let total = 0;
    for (const r of this.reservations.values()) {
      if (!predicate(r)) continue;
      if (r.status === 'SETTLED') {
        total += r.actualTokens ?? r.reservedTokens;
      } else {
        // RESERVED or UNKNOWN retain conservative reservation
        total += r.reservedTokens;
      }
    }
    return total;
  }
}
