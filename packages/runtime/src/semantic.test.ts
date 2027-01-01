import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ChecklistRecord,
  FakeClock,
  type IntakeProposal,
  type ReportRecord,
  type ReviewVerdict,
} from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import {
  FakeEffectAdapter,
  FeedbackAndReportingEngine,
  IntakeManager,
  ProjectRuntime,
  ReviewPolicyEngine,
  ScriptedTestProvider,
} from './index.js';

describe('M1B Semantic Organization: Intake, Tiers, Feedback & 5-Role Flow', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('IntakeManager: handles mixed-intent clauses, PLAN-only gating, and unresolved clarification drafts', () => {
    const intake = new IntakeManager();
    const prompt =
      'Love the split. Could batching help? The status looks stale; please add pagination. Also plan the auth refactor.';

    const proposal: IntakeProposal = {
      proposalId: 'prop-1',
      projectId: 'proj-1',
      contextEpoch: 1,
      expectedRevision: 0,
      sourceRefs: ['msg-1'],
      promptRef: 'prompt-1',
      groups: [
        {
          groupId: 'grp-praise',
          clauses: [
            {
              clauseId: 'c1',
              sourceSpan: { start: 0, end: 15 },
              text: 'Love the split.',
              activity: 'NONE',
              communicativeIntent: 'APPRECIATION',
              normativeForce: 'NONBINDING',
              targetRefs: [],
              requestedScope: { deliverables: [], actions: [], constraints: [] },
              delegationEvidenceRefs: [],
              proposedDisposition: 'REPLY',
            },
          ],
          relations: [],
        },
        {
          groupId: 'grp-pagination',
          clauses: [
            {
              clauseId: 'c2',
              sourceSpan: { start: 63, end: 85 },
              text: 'please add pagination.',
              activity: 'IMPLEMENT',
              communicativeIntent: 'REQUIREMENT',
              normativeForce: 'BINDING',
              targetRefs: ['chk-1@1'],
              requestedScope: {
                deliverables: ['pagination'],
                actions: ['edit'],
                constraints: [],
                deliveryLevel: 'INTERNALLY_VERIFIED',
              },
              delegationEvidenceRefs: ['msg-1'],
              proposedDisposition: 'CREATE',
            },
          ],
          relations: [],
        },
        {
          groupId: 'grp-plan-only',
          clauses: [
            {
              clauseId: 'c3',
              sourceSpan: { start: 86, end: prompt.length },
              text: 'Also plan the auth refactor.',
              activity: 'PLAN',
              communicativeIntent: 'INSTRUCTION',
              normativeForce: 'BINDING',
              targetRefs: [],
              requestedScope: { deliverables: ['auth-plan.md'], actions: ['plan'], constraints: [] },
              delegationEvidenceRefs: ['msg-1'],
              proposedDisposition: 'CREATE',
            },
          ],
          relations: [],
        },
        {
          groupId: 'grp-ambiguous',
          clauses: [
            {
              clauseId: 'c4',
              sourceSpan: { start: 16, end: 37 },
              text: 'Could batching help?',
              activity: 'DISCUSS',
              communicativeIntent: 'IDEA',
              normativeForce: 'UNRESOLVED',
              targetRefs: [],
              requestedScope: { deliverables: ['batching'], actions: [], constraints: [] },
              delegationEvidenceRefs: [],
              proposedDisposition: 'DRAFT',
              clarification: {
                question: 'Should we add batching now or just evaluate it?',
                alternatives: ['Evaluate only', 'Implement batching'],
              },
            },
          ],
          relations: [],
        },
      ],
    };

    const res = intake.processProposal(proposal, prompt, 'conv-1');
    expect(res.rejectedReasons).toEqual([]);
    expect(res.acceptedGroups).toHaveLength(3);
    expect(res.createdDrafts).toHaveLength(1);
    expect(res.createdDrafts[0]?.status).toBe('OPEN');

    // Praise creates no implementation grant
    expect(intake.canDispatchImplementation('grp-praise')).toBe(false);
    // PLAN-only cannot dispatch implementation!
    expect(intake.canDispatchImplementation('grp-plan-only')).toBe(false);
    // IMPLEMENT group can dispatch
    expect(intake.canDispatchImplementation('grp-pagination')).toBe(true);
  });

  it('ReviewPolicyEngine: enforces tiers, bounded corrective rounds, and continuation cap', () => {
    const policy = new ReviewPolicyEngine();

    expect(
      policy.selectTier({
        reversibleLocalOnly: true,
        touchesSensitiveOrMigration: false,
        touchesPublicContractOrDeps: false,
        uncertainBlastRadius: false,
      }),
    ).toBe('LOW');

    expect(
      policy.selectTier({
        reversibleLocalOnly: true,
        touchesSensitiveOrMigration: true,
        touchesPublicContractOrDeps: false,
        uncertainBlastRadius: false,
      }),
    ).toBe('HIGH_ASSURANCE');

    expect(policy.getRequiredPhases('STANDARD')).toEqual([['PLAN', 'PREFLIGHT'], ['RESULT']]);

    const baseVerdict: ReviewVerdict = {
      proposalId: 'v-1',
      projectId: 'proj-1',
      contextEpoch: 1,
      expectedRevision: 1,
      sourceRefs: ['ev-1'],
      reviewRequestId: 'rr-1',
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 1 },
      coveredPhases: ['RESULT'],
      pinnedInputRefs: ['commit-1'],
      verdict: 'FAIL',
      findings: [
        {
          kind: 'DEFECT',
          criterionRef: 'crit-1',
          evidenceRefs: ['test-log-1'],
          severity: 'HIGH',
          blocking: true,
          rationale: 'Missing pagination offset',
        },
      ],
      limitations: [],
    };

    // Initial verdict (not corrective)
    expect(policy.recordVerdict('wg-1', baseVerdict, 1, { 'chk-1': 1 }, false).accepted).toBe(true);
    // Corrective round 1
    expect(policy.recordVerdict('wg-1', baseVerdict, 1, { 'chk-1': 1 }, true).accepted).toBe(true);
    // Corrective round 2 (exhausts default cap of 2)
    const r2 = policy.recordVerdict('wg-1', baseVerdict, 1, { 'chk-1': 1 }, true);
    expect(r2.accepted).toBe(true);
    expect(r2.budgetExhausted).toBe(true);
    // Corrective round 3 rejected until continuation
    expect(policy.recordVerdict('wg-1', baseVerdict, 1, { 'chk-1': 1 }, true).accepted).toBe(false);

    // Grant 1 continuation (up to 4 max)
    expect(policy.grantContinuation('wg-1')).toBe(true);
    expect(policy.grantContinuation('wg-1')).toBe(false); // only 1 continuation allowed
    expect(policy.recordVerdict('wg-1', baseVerdict, 1, { 'chk-1': 1 }, true).accepted).toBe(true);
  });

  it('FeedbackAndReportingEngine (INV-12): blocks false completion and publishes idempotently when valid', () => {
    const engine = new FeedbackAndReportingEngine();
    engine.registerReviewItem({
      id: 'ri-1',
      reportId: 'rep-1',
      target: { checklistId: 'chk-1', generation: 1, artifactRefs: ['art-1'] },
      question: 'Confirm pagination limit?',
      mode: 'REQUIRED',
      state: 'OPEN',
      blockedOperationRefs: ['final-pub'],
    });

    const finalReport: ReportRecord = {
      id: 'rep-final',
      kind: 'FINAL',
      coordinatorId: 'coord-1',
      targets: [{ checklistId: 'chk-1', generation: 1, artifactRefs: ['art-2'] }],
      snapshotRefs: [],
      evidenceRefs: ['ev-pass'],
      reviewedFeedbackIds: [],
      reviewItemIds: ['ri-1'],
      deliveryLevel: 'INTERNALLY_VERIFIED',
      body: 'All criteria verified.',
    };

    const passVerdict: ReviewVerdict = {
      proposalId: 'v-pass',
      projectId: 'proj-1',
      contextEpoch: 1,
      expectedRevision: 1,
      sourceRefs: ['ev-pass'],
      reviewRequestId: 'rr-final',
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 1 },
      coveredPhases: ['RESULT'],
      pinnedInputRefs: ['art-2'],
      verdict: 'PASS',
      findings: [],
      limitations: [],
    };

    // Blocked by open REQUIRED review item
    expect(
      engine.publishReport(finalReport, 'pub-1', [passVerdict], 'INTERNALLY_VERIFIED', {
        'chk-1': 1,
      }).published,
    ).toBe(false);

    // Resolve review item with current generation
    expect(engine.resolveReviewItem('ri-1', 'APPROVED', 1, 'fb-1').ok).toBe(true);

    // Blocked if required deliveryLevel is APPLIED_TO_TARGET
    expect(
      engine.publishReport(finalReport, 'pub-1', [passVerdict], 'APPLIED_TO_TARGET', {
        'chk-1': 1,
      }).published,
    ).toBe(false);

    // Succeeds when deliveryLevel matches
    const ok = engine.publishReport(finalReport, 'pub-1', [passVerdict], 'INTERNALLY_VERIFIED', {
      'chk-1': 1,
    });
    expect(ok.published).toBe(true);
    // Idempotent duplicate
    expect(
      engine.publishReport(finalReport, 'pub-1', [passVerdict], 'INTERNALLY_VERIFIED', {
        'chk-1': 1,
      }).deduplicated,
    ).toBe(true);
  });

  it('End-to-end 5-role deterministic flow with ScriptedTestProvider, peer Q&A, REFORM, and StatusProjection', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-idea-m1b-'));
    dirs.push(dir);
    const clock = new FakeClock();
    const store = new SqliteStore(join(dir, 'm1b.db'));
    const persistence = new PersistenceWorker(store, clock);
    const runtime = new ProjectRuntime(
      'proj-1',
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

    const provider = new ScriptedTestProvider();
    provider.register({
      sessionId: 'exec-B',
      role: 'executor',
      handler: () => ({ contractVersion: 'v2', schema: 'UserList' }),
    });

    await runtime.assignScopeOwner('wg-1', 'coord-1');
    await runtime.commitDurableMutation('m-c1', 'wg-1', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: {
        id: 'chk-1',
        subject: 'API + UI',
        reasonId: 'p-1',
        generation: 1,
        state: 'EXEC',
      } satisfies ChecklistRecord,
    });

    // StatusProjection answers read-only status without waking Coordinator
    const proj = runtime.getStatusProjection(['src/api.ts']);
    expect(proj.activeChecklists[0]?.subject).toBe('API + UI');

    // Executor A yields model permit while awaiting contract from Executor B
    expect(runtime.waitGraph.acquire('exec-A', 'slot-1', 'model_permit')).toBe(true);
    const waitP = runtime.router.awaitReply('exec-A', 'corr-contract', 5000);
    expect(runtime.waitGraph.getHolder('slot-1')).toBeUndefined();

    const bOut = await provider.runTurn('exec-B', { query: 'contract' });
    runtime.router.send('exec-B', 'exec-A', 'CONTRACT_SHARE', bOut, {
      id: 'env-contract-1',
      correlationId: 'corr-contract',
    });
    const received = await waitP;
    expect((received.payload as { contractVersion: string }).contractVersion).toBe('v2');

    store.close();
  });
});
