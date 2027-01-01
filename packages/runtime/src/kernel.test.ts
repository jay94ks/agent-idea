import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type BudgetLimits,
  type ChecklistRecord,
  type ExecutionAttempt,
  FakeClock,
  type FenceVector,
  type MilestoneRecord,
} from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import {
  AdaptiveDebounce,
  DagScheduler,
  FakeEffectAdapter,
  ProjectRuntime,
  RecoveryManager,
  createInitialDomainState,
  reduceProjectEvent,
} from './index.js';

const DEFAULT_LIMITS: BudgetLimits = {
  applicationMaxTokens: 1000,
  projectMaxTokens: 800,
  workGroupMaxTokens: 500,
  executionMaxTokens: 300,
  controlReservedTokens: 200,
};

describe('M1A Runtime Kernel Invariants (INV-01,02,03,05,06,07,09)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  function setupRuntime(limits: BudgetLimits = DEFAULT_LIMITS) {
    const dir = mkdtempSync(join(tmpdir(), 'agent-idea-rt-'));
    dirs.push(dir);
    const dbPath = join(dir, 'kernel.db');
    const clock = new FakeClock();
    const store = new SqliteStore(dbPath);
    const persistence = new PersistenceWorker(store, clock);
    const adapter = new FakeEffectAdapter();
    const runtime = new ProjectRuntime(
      'proj-1',
      'epoch-1',
      clock,
      store,
      persistence,
      adapter,
      limits,
    );
    return { dir, dbPath, clock, store, persistence, adapter, runtime };
  }

  it('INV-01 & INV-07: rejects non-executor effects and revokes pre/post handoff on STOP', async () => {
    const { runtime, adapter, store } = setupRuntime();

    await runtime.assignScopeOwner('wg-1', 'coord-1');
    const checklist: ChecklistRecord = {
      id: 'chk-1',
      subject: 'Implement API',
      reasonId: 'p-1',
      generation: 1,
      state: 'EXEC',
    };
    await runtime.commitDurableMutation('m-chk', 'wg-1', 'CHECKLIST_COMMITTED', 'controller', {
      checklist,
    });
    const attempt: ExecutionAttempt = {
      attemptId: 'att-1',
      milestoneId: 'ms-1',
      milestoneRevision: 1,
      sessionId: 'exec-1',
      executionEpoch: 1,
      ownershipEpoch: 1,
      targetVector: { 'chk-1': 1 },
      leaseExpiresAt: 999999,
      status: 'ACTIVE',
    };
    await runtime.commitDurableMutation('m-att', 'wg-1', 'ATTEMPT_STARTED', 'controller', {
      attempt,
    });

    const fence: FenceVector = {
      safetyEpoch: 1,
      ownershipEpoch: 1,
      executionEpoch: 1,
      targetVector: { 'chk-1': 1 },
    };

    // INV-07: Conversation role cannot prepare effects
    const forbidden = runtime.gateway.prepareEffect({
      operationId: 'op-bad',
      projectId: 'proj-1',
      executionId: 'att-1',
      sessionId: 'conv-1',
      role: 'conversation',
      scopeId: 'wg-1',
      target: 'file.ts',
      args: {},
      fence,
    });
    expect(forbidden.ok).toBe(false);
    expect(forbidden.reason).toContain('ROLE_NOT_AUTHORIZED_FOR_EFFECT');

    // Executor prepares and authorizes op-1
    const prep1 = runtime.gateway.prepareEffect({
      operationId: 'op-1',
      projectId: 'proj-1',
      executionId: 'att-1',
      sessionId: 'exec-1',
      role: 'executor',
      scopeId: 'wg-1',
      target: 'file.ts',
      args: { write: 1 },
      fence,
    });
    expect(prep1.ok).toBe(true);
    expect(runtime.gateway.authorizeDispatch('op-1', 'wg-1', 'exec-1', fence).ok).toBe(true);

    // Direct STOP before handoff -> CANCELLED_BEFORE_DISPATCH (INV-01)
    await runtime.admitStopControl('wg-1');
    const res1 = runtime.gateway.dispatchEffect('op-1', 'wg-1', 'exec-1', fence);
    expect(res1.state).toBe('CANCELLED_BEFORE_DISPATCH');
    expect(adapter.dispatchedOps.length).toBe(0);

    // Resume and dispatch op-2, then post-handoff revoke -> CANCEL_REQUESTED
    await runtime.commitDurableMutation('m-res', 'wg-1', 'SAFETY_RESUMED', 'controller', {
      scopeId: 'wg-1',
    });
    const fence2: FenceVector = { ...fence, safetyEpoch: runtime.getState().safetyEpoch };
    expect(
      runtime.gateway.prepareEffect({
        operationId: 'op-2',
        projectId: 'proj-1',
        executionId: 'att-1',
        sessionId: 'exec-1',
        role: 'executor',
        scopeId: 'wg-1',
        target: 'file2.ts',
        args: {},
        fence: fence2,
      }).ok,
    ).toBe(true);
    expect(runtime.gateway.authorizeDispatch('op-2', 'wg-1', 'exec-1', fence2).ok).toBe(true);
    adapter.nextOutcome = 'UNKNOWN';
    const res2 = runtime.gateway.dispatchEffect('op-2', 'wg-1', 'exec-1', fence2);
    expect(res2.state).toBe('UNKNOWN');
    const rev2 = runtime.gateway.revokePostHandoff('op-2');
    expect(rev2?.state).toBe('CANCEL_REQUESTED');
    expect(adapter.cancelRequests).toEqual(['op-2']);

    store.close();
  });

  it('INV-02 & INV-05: fences obsolete generation attempts and enforces single owner per scope', async () => {
    const { runtime, store } = setupRuntime();

    const own1 = await runtime.assignScopeOwner('wg-1', 'coord-1');
    expect(own1.ok).toBe(true);
    expect(own1.ownershipEpoch).toBe(1);

    // Stale ownership epoch rejected (INV-05)
    const staleOwn = await runtime.assignScopeOwner('wg-1', 'coord-2', 0);
    expect(staleOwn.ok).toBe(false);
    expect(staleOwn.reason).toContain('STALE_OWNERSHIP_EPOCH');

    await runtime.commitDurableMutation('m-c1', 'wg-1', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: {
        id: 'chk-1',
        subject: 'Build feature',
        reasonId: 'p-1',
        generation: 1,
        state: 'EXEC',
      } satisfies ChecklistRecord,
    });

    await runtime.commitDurableMutation('m-a1', 'wg-1', 'ATTEMPT_STARTED', 'controller', {
      attempt: {
        attemptId: 'att-1',
        milestoneId: 'ms-1',
        milestoneRevision: 1,
        sessionId: 'exec-1',
        executionEpoch: 1,
        ownershipEpoch: 1,
        targetVector: { 'chk-1': 1 },
        leaseExpiresAt: 999999,
        status: 'ACTIVE',
      } satisfies ExecutionAttempt,
    });

    // Bump checklist generation -> fences att-1 (INV-02)
    await runtime.commitDurableMutation(
      'm-bump',
      'wg-1',
      'CHECKLIST_GENERATION_BUMPED',
      'controller',
      { checklistId: 'chk-1', generation: 2, state: 'REFORM' },
    );

    const lateAccept = await runtime.acceptAttemptCompletion('att-1', { 'chk-1': 1 }, 1, 1);
    expect(lateAccept.accepted).toBe(false);
    expect(lateAccept.reason).toContain('ATTEMPT_NOT_ACTIVE:FENCED');

    store.close();
  });

  it('INV-03: retains scopeFence on ACK loss and replays identically after crash/recovery', async () => {
    const { dbPath, clock, store, persistence, adapter, runtime } = setupRuntime();

    await runtime.assignScopeOwner('wg-1', 'coord-1');
    runtime.saveSnapshot();

    // Inject ACK loss on next durable mutation
    persistence.setFaults({ dropNextAcks: 1 });
    const mutPromise = runtime.commitDurableMutation(
      'm-ack-loss',
      'wg-1',
      'CHECKLIST_COMMITTED',
      'controller',
      {
        checklist: {
          id: 'chk-2',
          subject: 'Ack loss test',
          reasonId: 'p-2',
          generation: 1,
          state: 'DOC',
        } satisfies ChecklistRecord,
      },
    );
    // Advance FakeClock to trigger deterministic ACK timeout
    clock.advanceBy(1000);
    const failedAck = await mutPromise;

    // Scope remains fenced until reconciled (or if awaitCommit didn't reject, we test reconcile)
    expect(failedAck.committed).toBe(false);
    expect(runtime.isScopeFenced('wg-1')).toBe(true);

    // Reconcile against committed SQLite prefix -> releases fence and applies transition once
    runtime.reconcilePendingMutations();
    expect(runtime.isScopeFenced('wg-1')).toBe(false);
    expect(runtime.getState().checklists['chk-2']?.subject).toBe('Ack loss test');

    const preCrashState = runtime.getState();
    store.close();

    // Simulate restart & recovery from snapshot + journal tail
    const store2 = new SqliteStore(dbPath);
    const persistence2 = new PersistenceWorker(store2, clock);
    const recovered = RecoveryManager.recover(
      'proj-1',
      'epoch-2',
      clock,
      store2,
      persistence2,
      adapter,
      DEFAULT_LIMITS,
    );

    expect(recovered.getState().checklists).toEqual(preCrashState.checklists);
    expect(recovered.getState().ownershipEpochs).toEqual(preCrashState.ownershipEpochs);
    expect(recovered.getState().appliedEventIds).toEqual(preCrashState.appliedEventIds);
    store2.close();
  });

  it('INV-06: releases permits on awaitReply, bypasses full ordinary mailbox, and detects wait cycles', async () => {
    const { runtime, clock, store } = setupRuntime();

    // Acquire permit for exec-A
    expect(runtime.waitGraph.acquire('exec-A', 'model-slot-1', 'model_permit')).toBe(true);
    expect(runtime.waitGraph.getHolder('model-slot-1')).toBe('exec-A');

    // Fill ordinary mailbox of exec-A (capacity 32)
    for (let i = 0; i < 32; i++) {
      expect(
        runtime.router.send('exec-C', 'exec-A', 'PROGRESS', { i }, { id: `fill-${i}` }).delivered,
      ).toBe(true);
    }
    expect(
      runtime.router.send('exec-C', 'exec-A', 'PROGRESS', { i: 99 }, { id: 'fill-overflow' })
        .delivered,
    ).toBe(false);

    // exec-A awaits correlated reply -> releases model-slot-1 immediately
    const replyPromise = runtime.router.awaitReply('exec-A', 'corr-1', 5000);
    expect(runtime.waitGraph.getHolder('model-slot-1')).toBeUndefined();

    // exec-B sends correlated reply -> delivered despite full ordinary mailbox
    const sent = runtime.router.send(
      'exec-B',
      'exec-A',
      'ANSWER',
      { contractVersion: 'v2' },
      { id: 'ans-1', correlationId: 'corr-1' },
    );
    expect(sent.delivered).toBe(true);
    const reply = await replyPromise;
    expect((reply.payload as { contractVersion: string }).contractVersion).toBe('v2');

    // Cycle detection: exec-A holds r1 waits r2, exec-B holds r2 waits r1
    expect(runtime.waitGraph.acquire('exec-A', 'r1', 'mcp_permit')).toBe(true);
    expect(runtime.waitGraph.acquire('exec-B', 'r2', 'mcp_permit')).toBe(true);
    expect(runtime.waitGraph.acquire('exec-A', 'r2', 'mcp_permit')).toBe(false);
    expect(runtime.waitGraph.acquire('exec-B', 'r1', 'mcp_permit')).toBe(false);

    const cycle = runtime.waitGraph.detectCycle();
    expect(cycle).not.toBeNull();
    expect(cycle).toContain('exec-A');
    expect(cycle).toContain('exec-B');

    // Timeout test
    const timeoutPromise = runtime.router.awaitReply('exec-B', 'corr-timeout', 1000);
    clock.advanceBy(1000);
    await expect(timeoutPromise).rejects.toThrow('REPLY_TIMEOUT:corr-timeout');

    store.close();
  });

  it('INV-09: enforces hierarchical budget admission, retains unknown outcomes, and preserves control lane', () => {
    const { runtime, store } = setupRuntime({
      applicationMaxTokens: 500,
      projectMaxTokens: 400,
      workGroupMaxTokens: 250,
      executionMaxTokens: 150,
      controlReservedTokens: 100,
    });

    // Execution limit (150) blocks 200
    expect(
      runtime.budget.reserve({
        reservationId: 'r1',
        projectId: 'proj-1',
        workGroupId: 'wg-1',
        executionId: 'ex-1',
        lane: 'WORK',
        tokens: 200,
      }).granted,
    ).toBe(false);

    // Reserve 150 for ex-1 and 100 for ex-2 (total wg-1 = 250)
    expect(
      runtime.budget.reserve({
        reservationId: 'r1',
        projectId: 'proj-1',
        workGroupId: 'wg-1',
        executionId: 'ex-1',
        lane: 'WORK',
        tokens: 150,
      }).granted,
    ).toBe(true);
    expect(
      runtime.budget.reserve({
        reservationId: 'r2',
        projectId: 'proj-1',
        workGroupId: 'wg-1',
        executionId: 'ex-2',
        lane: 'WORK',
        tokens: 100,
      }).granted,
    ).toBe(true);

    // Unknown outcome retains 150 conservative reservation
    runtime.budget.settle('r1', undefined, false);
    expect(
      runtime.budget.reserve({
        reservationId: 'r3',
        projectId: 'proj-1',
        workGroupId: 'wg-1',
        executionId: 'ex-3',
        lane: 'WORK',
        tokens: 50,
      }).granted,
    ).toBe(false);

    // Control lane remains available even when workGroup/project budget is exhausted
    expect(
      runtime.budget.reserve({
        reservationId: 'ctrl-1',
        projectId: 'proj-1',
        lane: 'CONTROL',
        tokens: 50,
      }).granted,
    ).toBe(true);

    store.close();
  });

  it('AdaptiveDebounce & DagScheduler: enforces burst/typing/hard-deadline and rejects DAG cycles', () => {
    const clock = new FakeClock();
    const batches: string[][] = [];
    const debounce = new AdaptiveDebounce(clock, (items) => batches.push(items));

    // Burst + typing capped at 15s hard deadline
    debounce.enqueue('msg-1');
    clock.advanceBy(500);
    debounce.enqueue('msg-2');
    clock.advanceBy(3500);
    expect(batches.length).toBe(0);
    debounce.signalTyping();
    expect(debounce.isTypingActive()).toBe(true);
    clock.advanceBy(11000);
    expect(batches).toEqual([['msg-1', 'msg-2']]);

    // Urgent bypasses debounce immediately
    debounce.enqueue('stop-now', { urgent: true });
    expect(batches.length).toBe(2);
    expect(batches[1]).toEqual(['stop-now']);

    // DAG cycle rejection
    const sched = new DagScheduler();
    const cyclic: MilestoneRecord[] = [
      {
        id: 'm1',
        revision: 1,
        targetChecklistGenerations: {},
        dependencyIds: ['m2'],
        state: 'PLANNED',
        ownerCoordinatorId: 'c1',
        ownershipEpoch: 1,
        workGroupId: 'wg-1',
      },
      {
        id: 'm2',
        revision: 1,
        targetChecklistGenerations: {},
        dependencyIds: ['m1'],
        state: 'PLANNED',
        ownerCoordinatorId: 'c1',
        ownershipEpoch: 1,
        workGroupId: 'wg-1',
      },
    ];
    expect(sched.loadMilestones(cyclic).valid).toBe(false);
  });

  it('Property-based interleaving: reference state machine matches SQLite replay across random commands & restarts', async () => {
    const { dbPath, clock, store, persistence, adapter, runtime } = setupRuntime();
    let refState = createInitialDomainState('proj-1', 'epoch-1');

    // Deterministic PRNG (LCG)
    let seed = 42;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    await runtime.assignScopeOwner('wg-1', 'coord-1');
    refState = reduceProjectEvent(refState, store.readJournalTail('proj-1', 0)[0]!.event);

    for (let step = 0; step < 30; step++) {
      const r = nextRand();
      if (r < 0.35) {
        const id = `chk-${step % 4}`;
        const existingGen = runtime.getState().checklists[id]?.generation ?? 0;
        const mut = await runtime.commitDurableMutation(
          `prop-${step}`,
          'wg-1',
          existingGen === 0 ? 'CHECKLIST_COMMITTED' : 'CHECKLIST_GENERATION_BUMPED',
          'controller',
          existingGen === 0
            ? {
                checklist: {
                  id,
                  subject: `Task ${id}`,
                  reasonId: `p-${step}`,
                  generation: 1,
                  state: 'EXEC',
                } satisfies ChecklistRecord,
              }
            : { checklistId: id, generation: existingGen + 1, state: 'REFORM' },
        );
        expect(mut.committed).toBe(true);
      } else if (r < 0.7) {
        const attId = `att-${step}`;
        const gen = runtime.getState().checklists['chk-0']?.generation ?? 1;
        await runtime.commitDurableMutation(
          `prop-${step}`,
          'wg-1',
          'ATTEMPT_STARTED',
          'controller',
          {
            attempt: {
              attemptId: attId,
              milestoneId: 'ms-0',
              milestoneRevision: 1,
              sessionId: 'exec-1',
              executionEpoch: step,
              ownershipEpoch: runtime.getState().ownershipEpochs['wg-1'] ?? 1,
              targetVector: { 'chk-0': gen },
              leaseExpiresAt: 999999,
              status: 'ACTIVE',
            } satisfies ExecutionAttempt,
          },
        );
      } else {
        await runtime.admitStopControl('wg-1');
        await runtime.commitDurableMutation(`res-${step}`, 'wg-1', 'SAFETY_RESUMED', 'controller', {
          scopeId: 'wg-1',
        });
      }

      if (step === 15) {
        runtime.saveSnapshot();
      }
    }

    const tail = store.readJournalTail('proj-1', 1);
    for (const row of tail) {
      refState = reduceProjectEvent(refState, row.event);
    }

    expect(runtime.getState().checklists).toEqual(refState.checklists);
    expect(runtime.getState().attempts).toEqual(refState.attempts);
    expect(runtime.getState().safetyEpoch).toEqual(refState.safetyEpoch);

    store.close();
    const store2 = new SqliteStore(dbPath);
    const recovered = RecoveryManager.recover(
      'proj-1',
      'epoch-replay',
      clock,
      store2,
      new PersistenceWorker(store2, clock),
      adapter,
      DEFAULT_LIMITS,
    );
    expect(recovered.getState().checklists).toEqual(refState.checklists);
    expect(recovered.getState().attempts).toEqual(refState.attempts);
    store2.close();
  });
});
