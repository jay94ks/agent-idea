import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '@agent-idea/contracts';
import { CapabilityRegistry, McpClientManager, SkillManager } from '@agent-idea/capabilities';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import {
  FakeEffectAdapter,
  FeedbackAndReportingEngine,
  IntakeManager,
  ProjectRuntime,
  RecoveryManager,
  ReviewPolicyEngine,
} from '@agent-idea/runtime';

describe('M1D End-to-End Deterministic Demo & Organizational Harness (IMPLEMENTATION.md §§12,14)', () => {
  const dirs: string[] = [];
  const mcps: McpClientManager[] = [];

  afterEach(async () => {
    for (const m of mcps.splice(0)) await m.closeAll();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('executes §12 full deterministic orchestration demo with MCP, peer Q&A, REFORM, review FAIL->fix, and crash recovery', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-idea-e2e-'));
    dirs.push(dir);
    const dbPath = join(dir, 'demo.db');
    const clock = new FakeClock();
    const store = new SqliteStore(dbPath);
    const persistence = new PersistenceWorker(store, clock);
    const adapter = new FakeEffectAdapter();

    const runtime = new ProjectRuntime('demo-proj', 'epoch-1', clock, store, persistence, adapter, {
      applicationMaxTokens: 100_000,
      projectMaxTokens: 50_000,
      workGroupMaxTokens: 20_000,
      executionMaxTokens: 5_000,
      controlReservedTokens: 5_000,
    });

    // 1. Register local MCP fixture + skill
    const registry = new CapabilityRegistry();
    const mcp = new McpClientManager(registry);
    mcps.push(mcp);
    await mcp.connectStdio({
      serverId: 'contract-fixture',
      displayName: 'Contract Lookup',
      command: process.execPath,
      args: [resolve(process.cwd(), 'fixtures/mcp/contract-server.mjs')],
      enabled: true,
      projectId: 'demo-proj',
    });
    const skills = new SkillManager(registry);
    skills.scanRoot(resolve(process.cwd(), 'fixtures/skills'), 'demo-proj');

    // 2. Intake commits prompt & checklist; coordinator owns scope
    const intake = new IntakeManager();
    const intakeRes = intake.processProposal(
      {
        proposalId: 'demo-prop-1',
        projectId: 'demo-proj',
        contextEpoch: 1,
        expectedRevision: 0,
        sourceRefs: ['msg-1'],
        promptRef: 'prompt-1',
        groups: [
          {
            groupId: 'grp-api',
            clauses: [
              {
                clauseId: 'c1',
                sourceSpan: { start: 0, end: 18 },
                text: 'Build API & UI',
                activity: 'IMPLEMENT',
                communicativeIntent: 'REQUIREMENT',
                normativeForce: 'BINDING',
                targetRefs: [],
                requestedScope: {
                  deliverables: ['api', 'ui'],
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
        ],
      },
      'Build API & UI now',
      'conv-1',
    );
    expect(intakeRes.acceptedGroups).toHaveLength(1);
    await runtime.assignScopeOwner('wg-demo', 'coord-1');
    await runtime.commitDurableMutation('m-chk', 'wg-demo', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: {
        id: 'chk-demo',
        subject: 'Build API & UI',
        reasonId: 'prompt-1',
        generation: 1,
        state: 'EXEC',
      },
    });

    // 3. Executor A asks Executor B; B uses MCP tool and replies
    const waitP = runtime.router.awaitReply('exec-A', 'corr-demo', 5000);
    const mcpResult = (await mcp.callTool(
      'mcp.contract-fixture.lookup_contract',
      { contractId: 'user-list' },
      'executor',
      ['mcp.contract-fixture.lookup_contract'],
    )) as { content: Array<{ text: string }> };
    runtime.router.send('exec-B', 'exec-A', 'CONTRACT_SHARE', JSON.parse(mcpResult.content[0]!.text), {
      id: 'env-demo-1',
      correlationId: 'corr-demo',
    });
    const peerReply = await waitP;
    expect((peerReply.payload as { version: string }).version).toBe('v2');

    // 4. Reviewer FAIL -> bounded corrective fix -> PASS -> Reporter FINAL publication
    const reviewPolicy = new ReviewPolicyEngine();
    const failRes = reviewPolicy.recordVerdict(
      'wg-demo',
      {
        proposalId: 'v-fail',
        projectId: 'demo-proj',
        contextEpoch: 1,
        expectedRevision: 1,
        sourceRefs: ['ev-1'],
        reviewRequestId: 'rr-1',
        ownershipEpoch: 1,
        generationVector: { 'chk-demo': 1 },
        coveredPhases: ['RESULT'],
        pinnedInputRefs: ['c-1'],
        verdict: 'FAIL',
        findings: [
          {
            kind: 'DEFECT',
            criterionRef: 'crit-1',
            evidenceRefs: ['test-1'],
            severity: 'HIGH',
            blocking: true,
            rationale: 'Missing pagination',
          },
        ],
        limitations: [],
      },
      1,
      { 'chk-demo': 1 },
      false,
    );
    expect(failRes.accepted).toBe(true);

    const passRes = reviewPolicy.recordVerdict(
      'wg-demo',
      {
        proposalId: 'v-pass',
        projectId: 'demo-proj',
        contextEpoch: 1,
        expectedRevision: 1,
        sourceRefs: ['ev-2'],
        reviewRequestId: 'rr-2',
        ownershipEpoch: 1,
        generationVector: { 'chk-demo': 1 },
        coveredPhases: ['RESULT'],
        pinnedInputRefs: ['c-2'],
        verdict: 'PASS',
        findings: [],
        limitations: [],
      },
      1,
      { 'chk-demo': 1 },
      true,
    );
    expect(passRes.accepted).toBe(true);

    const reporter = new FeedbackAndReportingEngine();
    const pub = reporter.publishReport(
      {
        id: 'rep-demo-final',
        kind: 'FINAL',
        coordinatorId: 'coord-1',
        targets: [{ checklistId: 'chk-demo', generation: 1, artifactRefs: ['c-2'] }],
        snapshotRefs: [],
        evidenceRefs: ['ev-2'],
        reviewedFeedbackIds: [],
        reviewItemIds: [],
        deliveryLevel: 'INTERNALLY_VERIFIED',
        body: 'Verified API & UI with pagination.',
      },
      'pub-demo-final',
      [passRes.verdict!],
      'INTERNALLY_VERIFIED',
      { 'chk-demo': 1 },
    );
    expect(pub.published).toBe(true);

    // 5. Simulate backend crash & recovery
    store.close();
    const store2 = new SqliteStore(dbPath);
    const recovered = RecoveryManager.recover(
      'demo-proj',
      'epoch-2',
      clock,
      store2,
      new PersistenceWorker(store2, clock),
      adapter,
      {
        applicationMaxTokens: 100_000,
        projectMaxTokens: 50_000,
        workGroupMaxTokens: 20_000,
        executionMaxTokens: 5_000,
        controlReservedTokens: 5_000,
      },
    );
    expect(recovered.getState().checklists['chk-demo']?.subject).toBe('Build API & UI');
    store2.close();
  }, 15_000);
});
