import { createHash } from 'node:crypto';
import type {
  BudgetLimits,
  ChecklistRecord,
  DeskRequest,
  Clock,
  ExecutionAttempt,
  LiveEvent,
  MilestoneRecord,
  Role,
} from '@agent-idea/contracts';
import type { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { HierarchicalBudgetAllocator } from './budget-allocator.js';
import { EffectGateway, type EffectAdapter } from './effect-gateway.js';
import type { CurrentAuthoritySnapshot } from './fences.js';
import { MessageRouter } from './message-router.js';
import { DagScheduler } from './scheduler.js';
import { deskConditions, type DeskHold } from './desk-requests.js';
import { ResourceWaitGraph } from './wait-graph.js';

export interface ProjectDomainState {
  projectId: string;
  runtimeEpoch: string;
  safetyEpoch: number;
  stoppedScopes: string[];
  checklists: Record<string, ChecklistRecord>;
  milestones: Record<string, MilestoneRecord>;
  /** Deny later implementation edits. This list never grants research write access. */
  researchDocumentPaths?: string[];
  deskRequests?: Record<string, DeskRequest>;
  ownershipEpochs: Record<string, number>;
  ownershipOwners: Record<string, string>;
  attempts: Record<string, ExecutionAttempt>;
  revokedSessions: string[];
  appliedEventIds: string[];
  lastJournalSeq: number;
}

export interface PendingMutation {
  mutationId: string;
  scopeId: string;
  event: LiveEvent;
  journalSeq?: number;
  status: 'STAGED' | 'ADMITTED' | 'COMMITTED' | 'FAILED';
}

export interface ScriptedTurnScript {
  sessionId: string;
  role: Role;
  handler: (ctx: { turnIndex: number; prompt: unknown }) => Promise<unknown> | unknown;
}

export class ScriptedTestProvider {
  private scripts = new Map<string, ScriptedTurnScript>();
  private turnCounts = new Map<string, number>();

  register(script: ScriptedTurnScript): void {
    this.scripts.set(script.sessionId, script);
  }

  async runTurn(sessionId: string, prompt: unknown): Promise<unknown> {
    const script = this.scripts.get(sessionId);
    if (!script) {
      throw new Error(`No ScriptedTestProvider script registered for ${sessionId}`);
    }
    const idx = this.turnCounts.get(sessionId) ?? 0;
    this.turnCounts.set(sessionId, idx + 1);
    return script.handler({ turnIndex: idx, prompt });
  }
}

export function createInitialDomainState(projectId: string, runtimeEpoch: string): ProjectDomainState {
  return {
    projectId,
    runtimeEpoch,
    safetyEpoch: 1,
    stoppedScopes: [],
    checklists: {},
    milestones: {},
    ownershipEpochs: {},
    ownershipOwners: {},
    attempts: {},
    revokedSessions: [],
    appliedEventIds: [],
    lastJournalSeq: 0,
  };
}

/**
 * Pure deterministic reducer for INV-03 replay equivalence.
 */
export function reduceProjectEvent(
  prev: ProjectDomainState,
  event: LiveEvent,
): ProjectDomainState {
  if (prev.appliedEventIds.includes(event.eventId)) {
    return prev;
  }

  const next: ProjectDomainState = {
    ...prev,
    stoppedScopes: [...prev.stoppedScopes],
    checklists: { ...prev.checklists },
    milestones: { ...prev.milestones },
    ownershipEpochs: { ...prev.ownershipEpochs },
    ownershipOwners: { ...prev.ownershipOwners },
    attempts: { ...prev.attempts },
    revokedSessions: [...prev.revokedSessions],
    appliedEventIds: [...prev.appliedEventIds, event.eventId],
    lastJournalSeq: event.journalSeq ?? prev.lastJournalSeq,
  };

  const p = (event.payload ?? {}) as Record<string, unknown>;

  switch (event.kind) {
    case 'RESEARCH_DOCUMENT_AUTHORED': {
      const paths = prev.researchDocumentPaths ?? [];
      if (event.projectId === prev.projectId && event.sourceId === 'controller' && event.durability === 'DURABLE' &&
          typeof p.path === 'string' && !paths.includes(p.path)) {
        next.researchDocumentPaths = [...paths, p.path];
      }
      break;
    }
    case 'DESK_REQUESTED': {
      const request = p.request as DeskRequest;
      if (!prev.deskRequests?.[request.id]) {
        next.deskRequests = { ...prev.deskRequests, [request.id]: request };
      }
      break;
    }
    case 'DESK_RESPONDED': {
      const request = prev.deskRequests?.[p.widgetId as string];
      if (request && !request.response) {
        next.deskRequests = { ...prev.deskRequests, [request.id]: {
          ...request, response: p.response as DeskRequest['response'],
        } };
      }
      break;
    }
    case 'CHECKLIST_COMMITTED': {
      const c = p.checklist as ChecklistRecord;
      next.checklists[c.id] = { ...c };
      break;
    }
    case 'CHECKLIST_GENERATION_BUMPED': {
      const checklistId = p.checklistId as string;
      const newGen = p.generation as number;
      const existing = next.checklists[checklistId];
      if (existing) {
        next.checklists[checklistId] = {
          ...existing,
          generation: newGen,
          state: (p.state as ChecklistRecord['state']) ?? existing.state,
        };
      }
      // Fence active attempts targeting older generations of this checklist (INV-02)
      for (const [aid, att] of Object.entries(next.attempts)) {
        const targetGen = att.targetVector[checklistId];
        if (targetGen !== undefined && targetGen < newGen && att.status === 'ACTIVE') {
          next.attempts[aid] = { ...att, status: 'FENCED' };
        }
      }
      break;
    }
    case 'OWNERSHIP_ASSIGNED': {
      const scopeId = p.scopeId as string;
      const coordinatorSessionId = p.coordinatorSessionId as string;
      const epoch = p.ownershipEpoch as number;
      next.ownershipOwners[scopeId] = coordinatorSessionId;
      next.ownershipEpochs[scopeId] = epoch;
      break;
    }
    case 'MILESTONE_UPSERTED': {
      const m = p.milestone as MilestoneRecord;
      next.milestones[m.id] = { ...m };
      break;
    }
    case 'ATTEMPT_STARTED': {
      const att = p.attempt as ExecutionAttempt;
      next.attempts[att.attemptId] = { ...att };
      break;
    }
    case 'ATTEMPT_COMPLETED': {
      const attemptId = p.attemptId as string;
      const att = next.attempts[attemptId];
      if (att) {
        next.attempts[attemptId] = { ...att, status: 'COMPLETED' };
      }
      break;
    }
    case 'SAFETY_STOPPED': {
      const scopeId = (p.scopeId as string) ?? '*';
      next.safetyEpoch = (p.safetyEpoch as number) ?? next.safetyEpoch + 1;
      if (!next.stoppedScopes.includes(scopeId)) {
        next.stoppedScopes.push(scopeId);
      }
      break;
    }
    case 'SAFETY_RESUMED': {
      const scopeId = (p.scopeId as string) ?? '*';
      next.stoppedScopes = next.stoppedScopes.filter((s) => s !== scopeId);
      break;
    }
    case 'SESSION_REVOKED': {
      const sessionId = p.sessionId as string;
      if (!next.revokedSessions.includes(sessionId)) {
        next.revokedSessions.push(sessionId);
      }
      break;
    }
    default:
      break;
  }

  return next;
}

export class ProjectRuntime {
  private state: ProjectDomainState;
  private liveSeq = 0;
  private pendingMutations = new Map<string, PendingMutation>();
  private scopeFences = new Set<string>();

  public readonly waitGraph: ResourceWaitGraph;
  public readonly router: MessageRouter;
  public readonly scheduler: DagScheduler;
  public readonly budget: HierarchicalBudgetAllocator;
  public readonly gateway: EffectGateway;

  constructor(
    public readonly projectId: string,
    runtimeEpoch: string,
    private readonly clock: Clock,
    private readonly store: SqliteStore,
    private readonly persistence: PersistenceWorker,
    effectAdapter: EffectAdapter,
    budgetLimits: BudgetLimits,
    initialState?: ProjectDomainState,
  ) {
    this.state = initialState ?? createInitialDomainState(projectId, runtimeEpoch);
    this.waitGraph = new ResourceWaitGraph();
    this.router = new MessageRouter(clock, this.waitGraph);
    this.scheduler = new DagScheduler();
    this.budget = new HierarchicalBudgetAllocator(budgetLimits, clock, store);
    this.gateway = new EffectGateway(
      effectAdapter,
      clock,
      () => this.getAuthoritySnapshot(),
      store,
    );

    if (initialState) {
      this.budget.restoreFromStore(projectId);
      this.gateway.restoreFromStore(projectId);
      const ms = Object.values(initialState.milestones);
      if (ms.length > 0) {
        this.scheduler.loadMilestones(ms);
      }
    }
  }

  getState(): Readonly<ProjectDomainState> {
    return this.state;
  }

  getStatusProjection(touchedFilesSummary: string[] = []): {
    projectId: string;
    runtimeEpoch: string;
    asOfSeq: number;
    asOfTime: number;
    pendingMutationsCount: number;
    activeChecklists: Array<DeskHold & { id: string; subject: string; generation: number; state: string }>;
    activeMilestones: Array<DeskHold & { id: string; state: string; assignedSessionId?: string }>;
    activeBlockers: string[];
    touchedFilesSummary: string[];
    stale: boolean;
  } {
    const holds = deskConditions(this.state);
    return {
      projectId: this.projectId,
      runtimeEpoch: this.state.runtimeEpoch,
      asOfSeq: this.state.lastJournalSeq,
      asOfTime: this.clock.now(),
      pendingMutationsCount: this.pendingMutations.size,
      activeChecklists: Object.values(this.state.checklists).map((c) => ({
        ...holds.checklists.get(c.id),
        id: c.id,
        subject: c.subject,
        generation: c.generation,
        state: c.state,
      })),
      activeMilestones: Object.values(this.state.milestones).map((m) => ({
        ...holds.milestones.get(m.id),
        id: m.id,
        state: m.state,
        assignedSessionId: m.assignedSessionId,
      })),
      activeBlockers: Object.values(this.state.milestones)
        .filter((m) => m.state === 'BLOCKED' || holds.milestones.has(m.id))
        .map((m) => m.id),
      touchedFilesSummary,
      stale: false,
    };
  }

  isScopeFenced(scopeId: string): boolean {
    return this.scopeFences.has(scopeId) || this.scopeFences.has('*');
  }

  getAuthoritySnapshot(): CurrentAuthoritySnapshot {
    const checklistGenerations = new Map<string, number>();
    for (const c of Object.values(this.state.checklists)) {
      checklistGenerations.set(c.id, c.generation);
    }

    const ownershipEpochs = new Map<string, number>();
    for (const [k, v] of Object.entries(this.state.ownershipEpochs)) {
      ownershipEpochs.set(k, v);
    }

    const activeExecutionEpochs = new Map<string, number>();
    for (const att of Object.values(this.state.attempts)) {
      if (att.status === 'ACTIVE') {
        activeExecutionEpochs.set(att.milestoneId, att.executionEpoch);
        activeExecutionEpochs.set(att.attemptId, att.executionEpoch);
      }
    }

    return {
      safetyEpoch: this.state.safetyEpoch,
      stoppedScopes: new Set(this.state.stoppedScopes),
      ownershipEpochs,
      checklistGenerations,
      activeExecutionEpochs,
      revokedSessions: new Set(this.state.revokedSessions),
    };
  }

  /**
   * Direct Stop control lane: bumps safetyEpoch immediately in live memory and enqueues durable stop (INV-01).
   */
  async admitStopControl(scopeId = '*', sourceId = 'controller'): Promise<void> {
    const nextSafety = this.state.safetyEpoch + 1;
    this.state = {
      ...this.state,
      safetyEpoch: nextSafety,
      stoppedScopes: this.state.stoppedScopes.includes(scopeId)
        ? this.state.stoppedScopes
        : [...this.state.stoppedScopes, scopeId],
    };

    if (scopeId === '*') {
      for (const att of Object.values(this.state.attempts)) {
        this.router.cancelWaitsForActor(att.sessionId, 'SAFETY_STOP');
      }
    }

    const event = this.makeEvent('SAFETY_STOPPED', 'DURABLE', sourceId, {
      scopeId,
      safetyEpoch: nextSafety,
    });
    const res = this.persistence.enqueue(event, true);
    if (res.admitted && res.journalSeq !== undefined) {
      await this.persistence.awaitCommit(res.journalSeq);
      this.state = reduceProjectEvent(this.state, { ...event, journalSeq: res.journalSeq });
    }
  }

  /**
   * Two-phase durable mutation (RUNTIME.md §4):
   * Stage -> ScopeFence -> Enqueue -> Contiguous ACK -> Deterministic Reduce -> Unfence.
   */
  async commitDurableMutation(
    mutationId: string,
    scopeId: string,
    kind: string,
    sourceId: string,
    payload: unknown,
    precondition?: (state: Readonly<ProjectDomainState>) => { ok: boolean; reason?: string },
  ): Promise<{ committed: boolean; journalSeq?: number; reason?: string }> {
    if (this.isScopeFenced(scopeId)) {
      return { committed: false, reason: `SCOPE_FENCED_BY_PENDING_MUTATION:${scopeId}` };
    }

    if (precondition) {
      const check = precondition(this.state);
      if (!check.ok) {
        return { committed: false, reason: check.reason };
      }
    }

    const event = this.makeEvent(kind, 'DURABLE', sourceId, payload);
    const pending: PendingMutation = {
      mutationId,
      scopeId,
      event,
      status: 'STAGED',
    };
    this.pendingMutations.set(mutationId, pending);
    this.scopeFences.add(scopeId);

    const enq = this.persistence.enqueue(event);
    if (!enq.admitted || enq.journalSeq === undefined) {
      // Definitively uncommitted rejection: release fence
      this.pendingMutations.delete(mutationId);
      this.scopeFences.delete(scopeId);
      return { committed: false, reason: enq.reason ?? 'ENQUEUE_REJECTED' };
    }

    pending.journalSeq = enq.journalSeq;
    pending.status = 'ADMITTED';

    try {
      await this.persistence.awaitCommit(enq.journalSeq);
    } catch (err) {
      // Unknown commit outcome: KEEP fence until reconciled!
      pending.status = 'FAILED';
      return {
        committed: false,
        journalSeq: enq.journalSeq,
        reason: err instanceof Error ? err.message : 'COMMIT_WAIT_FAILED',
      };
    }

    const stamped: LiveEvent = { ...event, journalSeq: enq.journalSeq };
    this.state = reduceProjectEvent(this.state, stamped);
    pending.status = 'COMMITTED';
    this.pendingMutations.delete(mutationId);
    this.scopeFences.delete(scopeId);

    return { committed: true, journalSeq: enq.journalSeq };
  }

  /**
   * Reconciles a pending mutation after an ACK loss or commit failure (INV-03).
   */
  reconcilePendingMutations(): void {
    const persistedTail = this.store.readJournalTail(this.projectId, this.state.lastJournalSeq);
    for (const row of persistedTail) {
      this.state = reduceProjectEvent(this.state, row.event);
    }

    for (const [id, pending] of [...this.pendingMutations.entries()]) {
      if (this.state.appliedEventIds.includes(pending.event.eventId)) {
        this.pendingMutations.delete(id);
        this.scopeFences.delete(pending.scopeId);
      }
    }
  }

  /**
   * Assigns or recovers single owner per scope (INV-05).
   */
  async assignScopeOwner(
    scopeId: string,
    coordinatorSessionId: string,
    expectedEpoch?: number,
  ): Promise<{ ok: boolean; ownershipEpoch?: number; reason?: string }> {
    const currentEpoch = this.state.ownershipEpochs[scopeId] ?? 0;
    if (expectedEpoch !== undefined && expectedEpoch !== currentEpoch) {
      return { ok: false, reason: `STALE_OWNERSHIP_EPOCH:${expectedEpoch}!=${currentEpoch}` };
    }

    const nextEpoch = currentEpoch + 1;
    const res = await this.commitDurableMutation(
      `own-${scopeId}-${nextEpoch}-${this.clock.monotonicNow()}`,
      scopeId,
      'OWNERSHIP_ASSIGNED',
      'controller',
      { scopeId, coordinatorSessionId, ownershipEpoch: nextEpoch },
    );

    if (!res.committed) {
      return { ok: false, reason: res.reason };
    }
    return { ok: true, ownershipEpoch: nextEpoch };
  }

  /**
   * Validates and accepts an execution attempt completion only if generations, ownership, and execution epoch match (INV-02, INV-05).
   */
  async acceptAttemptCompletion(
    attemptId: string,
    claimedTargetVector: Record<string, number>,
    claimedOwnershipEpoch: number,
    claimedExecutionEpoch: number,
  ): Promise<{ accepted: boolean; reason?: string }> {
    const att = this.state.attempts[attemptId];
    if (!att) return { accepted: false, reason: 'ATTEMPT_NOT_FOUND' };
    if (att.status !== 'ACTIVE') {
      return { accepted: false, reason: `ATTEMPT_NOT_ACTIVE:${att.status}` };
    }
    if (att.executionEpoch !== claimedExecutionEpoch) {
      return { accepted: false, reason: 'STALE_EXECUTION_EPOCH' };
    }

    const milestone = this.state.milestones[att.milestoneId];
    const scopeId = milestone?.workGroupId ?? 'default';
    const currentOwnerEpoch = this.state.ownershipEpochs[scopeId];
    if (currentOwnerEpoch !== undefined && currentOwnerEpoch !== claimedOwnershipEpoch) {
      return { accepted: false, reason: 'STALE_OWNERSHIP_EPOCH' };
    }

    for (const [checklistId, gen] of Object.entries(claimedTargetVector)) {
      const currentGen = this.state.checklists[checklistId]?.generation;
      if (currentGen === undefined || currentGen !== gen) {
        return { accepted: false, reason: `OBSOLETE_INTENT_GENERATION:${checklistId}` };
      }
    }

    const res = await this.commitDurableMutation(
      `complete-${attemptId}`,
      scopeId,
      'ATTEMPT_COMPLETED',
      'controller',
      { attemptId },
    );
    return { accepted: res.committed, reason: res.reason };
  }

  saveSnapshot(): string {
    const stateJson = JSON.stringify(this.state);
    const checksum = createHash('sha256').update(stateJson).digest('hex');
    const snapshotId = `snap-${this.projectId}-${this.state.lastJournalSeq}-${this.clock.now()}`;
    this.store.saveSnapshot({
      snapshotId,
      projectId: this.projectId,
      journalSeq: this.state.lastJournalSeq,
      schemaVersion: 1,
      checksum,
      stateJson,
      createdAt: this.clock.now(),
    });
    return snapshotId;
  }

  private makeEvent(
    kind: string,
    durability: LiveEvent['durability'],
    sourceId: string,
    payload: unknown,
  ): LiveEvent {
    this.liveSeq += 1;
    return {
      projectId: this.projectId,
      runtimeEpoch: this.state.runtimeEpoch,
      eventId: `${this.state.runtimeEpoch}-ev-${this.liveSeq}`,
      liveSeq: this.liveSeq,
      kind,
      durability,
      sourceId,
      causationIds: [],
      payload,
    };
  }
}

export class RecoveryManager {
  static recover(
    projectId: string,
    newRuntimeEpoch: string,
    clock: Clock,
    store: SqliteStore,
    persistence: PersistenceWorker,
    effectAdapter: EffectAdapter,
    budgetLimits: BudgetLimits,
  ): ProjectRuntime {
    const snap = store.loadLatestSnapshot(projectId);
    let state: ProjectDomainState;
    let afterSeq = 0;

    if (snap) {
      const actualChecksum = createHash('sha256').update(snap.stateJson).digest('hex');
      if (actualChecksum !== snap.checksum) {
        throw new Error(`Snapshot checksum mismatch for ${snap.snapshotId}`);
      }
      state = JSON.parse(snap.stateJson) as ProjectDomainState;
      state.runtimeEpoch = newRuntimeEpoch;
      afterSeq = snap.journalSeq;
    } else {
      state = createInitialDomainState(projectId, newRuntimeEpoch);
    }

    const tail = store.readJournalTail(projectId, afterSeq);
    for (const row of tail) {
      state = reduceProjectEvent(state, row.event);
    }

    return new ProjectRuntime(
      projectId,
      newRuntimeEpoch,
      clock,
      store,
      persistence,
      effectAdapter,
      budgetLimits,
      state,
    );
  }
}
