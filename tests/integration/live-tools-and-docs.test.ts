import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { FakeClock } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { executeLiveToolCall } from '../../apps/backend/src/live-tool-runner.js';

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Live Tool Runner Completeness & Role-Scoped Runtime Docs', () => {
  function setupRuntime(prefix: string) {
    const dataRoot = makeTempDir(`${prefix}-data-`);
    const wsRoot = makeTempDir(`${prefix}-ws-`);
    const clock = new FakeClock(1_700_000_000_000);
    const store = new SqliteStore(join(dataRoot, 'rt.db'));
    const persistence = new PersistenceWorker(store, clock);
    const runtime = new ProjectRuntime(
      'proj-tools',
      'ep-1',
      clock,
      store,
      persistence,
      new FakeEffectAdapter(),
      {
        applicationMaxTokens: 500_000,
        safetyControlReservedTokens: 50_000,
        maxTotalConcurrency: 4,
        maxWorkConcurrency: 3,
        reservedControlPermits: 1,
        maxActiveSessions: 8,
      },
    );
    const registry = new CapabilityRegistry();
    const skillManager = new SkillManager(registry);
    return { dataRoot, wsRoot, clock, runtime, registry, skillManager };
  }

  it('allows role-scoped documents.write inside .agent-idea/docs while denying source writes for non-executors (INV-07)', async () => {
    const env = setupRuntime('agent-idea-rt-docs');

    const coordDoc = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'coord-proj-tools',
        role: 'coordinator',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'c1',
        name: 'documents.write',
        argumentsJson: '{}',
        parsedArguments: {
          docRef: 'checklists/chk-1.md',
          content: '# Checklist 1 Spec\n\nAcceptance criteria...',
        },
      },
    );
    expect(coordDoc.ok).toBe(true);
    expect(readFileSync(join(env.wsRoot, '.agent-idea/docs/checklists/chk-1.md'), 'utf8')).toContain(
      'Checklist 1 Spec',
    );

    const repDoc = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'rep-1',
        role: 'reporter',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'c2',
        name: 'documents.write',
        argumentsJson: '{}',
        parsedArguments: {
          docRef: 'reports/rep-1.md',
          content: '# Final Report',
        },
      },
    );
    expect(repDoc.ok).toBe(true);

    // Coordinator is still denied workspace.write on project source files (INV-07)
    const coordSrc = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'coord-proj-tools',
        role: 'coordinator',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'c3',
        name: 'workspace.write',
        argumentsJson: '{}',
        parsedArguments: { path: 'src/index.ts', content: 'export const x = 1;' },
      },
    );
    expect(coordSrc.ok).toBe(false);
    expect(coordSrc.output).toContain('WRITE_DENIED_FOR_ROLE:coordinator');
  });

  it('applies real Codex structured patches and unified diffs via builtin.apply_patch and blocks traversal', async () => {
    const env = setupRuntime('agent-idea-patch');
    const baseCtx = {
      projectId: 'proj-tools',
      sessionId: 'exec-1',
      role: 'executor' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'RESTRICTED' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    // Codex structured patch: add nested file, update it, delete temp file
    writeFileSync(join(env.wsRoot, 'obsolete.txt'), 'bye', 'utf8');
    const codexPatch = [
      '*** Begin Patch',
      '*** Add File: src/app.js',
      '+export const a = 1;',
      '+export const b = 2;',
      '*** Delete File: obsolete.txt',
      '*** End Patch',
    ].join('\n');
    const addRes = await executeLiveToolCall(baseCtx, {
      callId: 'p1',
      name: 'builtin.apply_patch',
      argumentsJson: '{}',
      parsedArguments: { patch: codexPatch },
    });
    expect(addRes.ok).toBe(true);
    expect(readFileSync(join(env.wsRoot, 'src/app.js'), 'utf8')).toBe(
      'export const a = 1;\nexport const b = 2;',
    );
    expect(existsSync(join(env.wsRoot, 'obsolete.txt'))).toBe(false);

    // Unified diff update
    const udiff = [
      '--- a/src/app.js',
      '+++ b/src/app.js',
      '@@ -1,2 +1,2 @@',
      ' export const a = 1;',
      '-export const b = 2;',
      '+export const b = 42;',
    ].join('\n');
    const updRes = await executeLiveToolCall(baseCtx, {
      callId: 'p2',
      name: 'builtin.apply_patch',
      argumentsJson: '{}',
      parsedArguments: { patch: udiff },
    });
    expect(updRes.ok).toBe(true);
    expect(readFileSync(join(env.wsRoot, 'src/app.js'), 'utf8')).toBe(
      'export const a = 1;\nexport const b = 42;',
    );

    // Traversal rejected
    const badPatch = ['*** Begin Patch', '*** Add File: ../escape.txt', '+evil', '*** End Patch'].join('\n');
    const badRes = await executeLiveToolCall(baseCtx, {
      callId: 'p3',
      name: 'builtin.apply_patch',
      argumentsJson: '{}',
      parsedArguments: { patch: badPatch },
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.output).toContain('PATH_TRAVERSAL_BLOCKED');
  });

  it('routes builtin.workspace_exec through ToolGateway sandbox and blocks RESTRICTED exec/qemu', async () => {
    const env = setupRuntime('agent-idea-sbx-exec');
    const restrictedExec = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'exec-1',
        role: 'executor',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'e1',
        name: 'builtin.workspace_exec',
        argumentsJson: '{}',
        parsedArguments: { command: 'echo hello' },
      },
    );
    expect(restrictedExec.ok).toBe(false);
    expect(restrictedExec.output).toContain('EXECUTION_MODE_RESTRICTED');

    const restrictedQemu = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'exec-1',
        role: 'executor',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'q1',
        name: 'builtin.qemu_emulator',
        argumentsJson: '{}',
        parsedArguments: { arch: 'x86_64' },
      },
    );
    expect(restrictedQemu.ok).toBe(false);
    expect(restrictedQemu.output).toContain('EMULATOR_DENIED_IN_RESTRICTED_MODE');

    const trustedExec = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'exec-1',
        role: 'executor',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'TRUSTED_HOST_EXECUTION',
        sandboxBackend: 'sanitized-env',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'e2',
        name: 'builtin.workspace_exec',
        argumentsJson: '{}',
        parsedArguments: { command: 'echo sandbox-ok' },
      },
    );
    expect(trustedExec.ok).toBe(true);
    const parsed = JSON.parse(trustedExec.output) as { stdout: string; backend: string };
    expect(parsed.stdout).toContain('sandbox-ok');
    expect(parsed.backend).toBe('sanitized-env');
  });

  it('persists per-project sessionCompactThresholdTokens override across restart', async () => {
    const appDataRoot = makeTempDir('agent-idea-proj-budget-data-');
    const targetDir = makeTempDir('agent-idea-proj-budget-ws-');
    mkdirSync(targetDir, { recursive: true });

    const h1 = new BackendIpcHandler(appDataRoot);
    await h1.handle({
      id: 'o1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-b',
      name: 'budget-demo',
      targetDir,
    });
    const setRes = await h1.handle({
      id: 's1',
      type: 'SET_PROJECT_SETTINGS',
      projectId: 'proj-b',
      sessionCompactThresholdTokens: 32_000,
    });
    expect(setRes.ok).toBe(true);

    const h2 = new BackendIpcHandler(appDataRoot);
    const effRes = await h2.handle({
      id: 'e1',
      type: 'GET_EFFECTIVE_SETTINGS',
      projectId: 'proj-b',
    });
    expect(effRes.ok).toBe(true);
    const eff = effRes.data as {
      projectOverrides: { sessionCompactThresholdTokens?: number };
      effective: { sessionCompactThresholdTokens?: number };
    };
    expect(eff.projectOverrides.sessionCompactThresholdTokens).toBe(32_000);
    expect(eff.effective.sessionCompactThresholdTokens).toBe(32_000);
  });

  it('normalizes nested intake.propose REVISE payloads, lists docs via documents.list, and smart-resolves documents.read', async () => {
    const env = setupRuntime('agent-idea-intake-docs');
    const baseCtx = {
      projectId: 'proj-tools',
      sessionId: 'conv-proj-tools',
      role: 'conversation' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'RESTRICTED' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    const addRes = await executeLiveToolCall(baseCtx, {
      callId: 'i1',
      name: 'intake.propose',
      argumentsJson: '{}',
      parsedArguments: { proposal: { clauses: [{ title: 'Original Minesweeper board' }] } },
    });
    expect(addRes.ok).toBe(true);
    const createdId = (JSON.parse(addRes.output) as { checklistIds: string[] }).checklistIds[0]!;
    expect(env.runtime.getState().checklists[createdId]?.subject).toBe('Original Minesweeper board');

    // Nested REVISE payload must extract clean subject text rather than JSON.stringify
    const revRes = await executeLiveToolCall(baseCtx, {
      callId: 'i2',
      name: 'intake.propose',
      argumentsJson: '{}',
      parsedArguments: {
        proposal: {
          clauses: [{ checklistId: createdId, action: 'REVISE', change: { subject: 'Upgraded SVG characters & chord reveal' } }],
        },
      },
    });
    expect(revRes.ok).toBe(true);
    expect(env.runtime.getState().checklists[createdId]?.subject).toBe('Upgraded SVG characters & chord reveal');
    expect(env.runtime.getState().checklists[createdId]?.subject.startsWith('{')).toBe(false);

    // documents.list discovers generated checklist doc
    const listRes = await executeLiveToolCall(baseCtx, {
      callId: 'dl1',
      name: 'documents.list',
      argumentsJson: '{}',
      parsedArguments: {},
    });
    expect(listRes.ok).toBe(true);
    const docs = (JSON.parse(listRes.output) as { documents: string[] }).documents;
    expect(docs).toContain(`.agent-idea/docs/checklists/${createdId}.md`);

    // documents.read resolves short filename inside checklists/
    const shortRead = await executeLiveToolCall(baseCtx, {
      callId: 'dr1',
      name: 'documents.read',
      argumentsJson: '{}',
      parsedArguments: { docRef: `${createdId}.md` },
    });
    expect(shortRead.ok).toBe(true);
    expect(shortRead.output).toContain('Original Minesweeper board');

    // Missing document returns structured DOCUMENT_NOT_FOUND with availableDocuments instead of raw ENOENT throw
    const missRead = await executeLiveToolCall(baseCtx, {
      callId: 'dr2',
      name: 'documents.read',
      argumentsJson: '{}',
      parsedArguments: { docRef: 'nonexistent.md' },
    });
    expect(missRead.ok).toBe(false);
    expect(JSON.parse(missRead.output).error).toBe('DOCUMENT_NOT_FOUND');
    expect(JSON.parse(missRead.output).availableDocuments).toContain(`.agent-idea/docs/checklists/${createdId}.md`);
  });

  it('automatically supersedes obsolete BLOCKED milestones when plan.propose targets the same checklist', async () => {
    const env = setupRuntime('agent-idea-supersede');
    const coordCtx = {
      projectId: 'proj-tools',
      sessionId: 'coord-proj-tools',
      role: 'coordinator' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'RESTRICTED' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    await env.runtime.commitDurableMutation('chk-s1', 'chk-s1', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: { id: 'chk-s1', subject: 'Upgrade game', generation: 1, state: 'NEW' },
    });
    await env.runtime.commitDurableMutation('ms-old', 'ms-old', 'MILESTONE_UPSERTED', 'coordinator', {
      milestone: {
        id: 'ms-old',
        revision: 1,
        state: 'BLOCKED',
        targetChecklistGenerations: { 'chk-s1': 1 },
        dependencyIds: [],
        ownerCoordinatorId: 'coord-proj-tools',
        ownershipEpoch: 1,
        workGroupId: 'wg-main',
      },
    });

    const planRes = await executeLiveToolCall(coordCtx, {
      callId: 'pl1',
      name: 'plan.propose',
      argumentsJson: '{}',
      parsedArguments: {
        proposal: {
          milestones: [{ id: 'ms-new-1', title: 'New pass', checklistIds: ['chk-s1'], dependencyIds: [] }],
        },
      },
    });
    expect(planRes.ok).toBe(true);
    expect(env.runtime.getState().milestones['ms-old']?.state).toBe('SUPERSEDED');
    expect(env.runtime.getState().milestones['ms-new-1']?.state).toBe('PLANNED');
  });

  it('uses tokenized multi-word matching for file_search and capabilities.list/search with safe fallbacks', async () => {
    const env = setupRuntime('agent-idea-tok-search');
    env.registry.register({
      id: 'builtin:workspace_exec',
      kind: 'builtin',
      sourceId: 'test',
      name: 'Workspace Command Execution',
      description: 'Run tests in sandbox',
      revision: '1',
      availability: 'available',
      effects: 'write',
      policyRef: 'test',
    });
    writeFileSync(join(env.wsRoot, 'index.html'), '<html></html>', 'utf8');
    writeFileSync(join(env.wsRoot, 'game.js'), 'export const x = 1;', 'utf8');

    const ctx = {
      projectId: 'proj-tools',
      sessionId: 'conv-1',
      role: 'conversation' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'TRUSTED_HOST_EXECUTION' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    const fsHit = await executeLiveToolCall(ctx, {
      callId: 'f1',
      name: 'builtin.file_search',
      argumentsJson: '{}',
      parsedArguments: { query: 'index.html Minesweeper game implementation' },
    });
    expect(fsHit.ok).toBe(true);
    const hitFiles = JSON.parse(fsHit.output).files as string[];
    expect(hitFiles).toEqual(expect.arrayContaining(['index.html', 'game.js']));

    const fsFallback = await executeLiveToolCall(ctx, {
      callId: 'f2',
      name: 'builtin.file_search',
      argumentsJson: '{}',
      parsedArguments: { query: 'nonexistent-xyz-module' },
    });
    expect(fsFallback.ok).toBe(true);
    expect(JSON.parse(fsFallback.output).files.length).toBeGreaterThanOrEqual(2);

    const capHit = await executeLiveToolCall(ctx, {
      callId: 'c1',
      name: 'capabilities.list',
      argumentsJson: '{}',
      parsedArguments: { filter: 'workspace execution' },
    });
    expect(capHit.ok).toBe(true);
    expect(JSON.parse(capHit.output)[0]?.id).toBe('builtin:workspace_exec');

    const capMiss = await executeLiveToolCall(ctx, {
      callId: 'c2',
      name: 'capabilities.search',
      argumentsJson: '{}',
      parsedArguments: { query: 'quantum-teleport' },
    });
    expect(capMiss.ok).toBe(true);
    expect(JSON.parse(capMiss.output).availableIds).toContain('builtin:workspace_exec');
  });

  it('retires obsolete checklists via intake.propose SUPERSEDE / CANCEL / ARCHIVE actions', async () => {
    const env = setupRuntime('agent-idea-intake-retire');
    await env.runtime.commitDurableMutation('seed-c1', 'chk-old-1', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-old-1',
        subject: 'Legacy 2D board task',
        reasonId: 'r1',
        generation: 1,
        state: 'VERIFY',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-old-1.md',
      },
    });
    await env.runtime.commitDurableMutation('seed-c2', 'chk-old-2', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-old-2',
        subject: 'Old report task',
        reasonId: 'r2',
        generation: 1,
        state: 'VERIFY',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-old-2.md',
      },
    });

    const retireRes = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'conv-1',
        role: 'conversation',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'ret-1',
        name: 'intake.propose',
        argumentsJson: '{}',
        parsedArguments: {
          proposal: {
            clauses: [
              { action: 'SUPERSEDE', existingChecklistId: 'chk-old-1', subject: 'Legacy 2D board task' },
              { action: 'ARCHIVE', existingChecklistId: 'chk-old-2', subject: 'Old report task' },
            ],
          },
        },
      },
    );
    expect(retireRes.ok).toBe(true);
    expect(env.runtime.getState().checklists['chk-old-1']?.state).toBe('CANCELLED');
    expect(env.runtime.getState().checklists['chk-old-2']?.state).toBe('ARCHIVED');
  });

  it('transitions VERIFY/EXEC checklists to REFORM when revised via intake.propose REVISE', async () => {
    const env = setupRuntime('agent-idea-intake-reform');
    await env.runtime.commitDurableMutation('seed-v1', 'chk-rev-1', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-rev-1',
        subject: 'Old 2D board',
        reasonId: 'r1',
        generation: 1,
        state: 'VERIFY',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-rev-1.md',
      },
    });
    const revRes = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'conv-1',
        role: 'conversation',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'rev-1',
        name: 'intake.propose',
        argumentsJson: '{}',
        parsedArguments: {
          proposal: {
            clauses: [{ action: 'REVISE', checklistId: 'chk-rev-1', subject: 'True real-time 3D walking-character board' }],
          },
        },
      },
    );
    expect(revRes.ok).toBe(true);
    expect(env.runtime.getState().checklists['chk-rev-1']?.state).toBe('REFORM');
    expect(env.runtime.getState().checklists['chk-rev-1']?.generation).toBe(2);
    expect(env.runtime.getState().checklists['chk-rev-1']?.subject).toBe('True real-time 3D walking-character board');
  });

  it('supersedes stale PLANNED and RUNNING milestones on plan.propose and fires onStateChanged', async () => {
    const env = setupRuntime('agent-idea-ms-supersede');
    await env.runtime.commitDurableMutation('seed-chk', 'chk-3d', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-3d',
        subject: '3D game board',
        reasonId: 'r1',
        generation: 1,
        state: 'NEW',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-3d.md',
      },
    });
    await env.runtime.commitDurableMutation('seed-m1', 'ms-old-plan', 'MILESTONE_UPSERTED', 'coordinator', {
      milestone: {
        id: 'ms-old-plan',
        title: 'Old planned',
        description: '',
        revision: 1,
        state: 'PLANNED',
        dependencyIds: [],
        acceptanceCriteria: [],
        targetChecklistGenerations: { 'chk-3d': 1 },
      },
    });
    await env.runtime.commitDurableMutation('seed-m2', 'ms-old-run', 'MILESTONE_UPSERTED', 'coordinator', {
      milestone: {
        id: 'ms-old-run',
        title: 'Old orphaned running',
        description: '',
        revision: 1,
        state: 'RUNNING',
        dependencyIds: [],
        acceptanceCriteria: [],
        targetChecklistGenerations: { 'chk-3d': 1 },
      },
    });

    const reasons: string[] = [];
    const planRes = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'coord-1',
        role: 'coordinator',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
        onStateChanged: (r) => reasons.push(r),
      },
      {
        callId: 'plan-new',
        name: 'plan.propose',
        argumentsJson: '{}',
        parsedArguments: {
          proposal: {
            milestones: [
              {
                id: 'ms-new-3d',
                title: 'New 3D implementation',
                checklistIds: ['chk-3d'],
                dependencyIds: [],
                acceptanceCriteria: ['True 3D canvas renders'],
              },
            ],
          },
        },
      },
    );
    expect(planRes.ok).toBe(true);
    expect(env.runtime.getState().milestones['ms-old-plan']?.state).toBe('SUPERSEDED');
    expect(env.runtime.getState().milestones['ms-old-run']?.state).toBe('SUPERSEDED');
    expect(env.runtime.getState().milestones['ms-new-3d']?.state).toBe('PLANNED');
    expect(reasons).toContain('MILESTONE_PLANNED');
  });

  it('recovers orphaned RUNNING and VERIFYING milestones on PROJECT_REOPEN', async () => {
    const appDataRoot = makeTempDir('agent-idea-orphan-ms-data-');
    const projDir = makeTempDir('agent-idea-orphan-ms-proj-');
    const h1 = new BackendIpcHandler(appDataRoot);
    const open = await h1.handle({
      id: 'op-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-orphan',
      name: 'orphan-demo',
      targetDir: projDir,
    });
    expect(open.ok).toBe(true);
    // Inject orphaned RUNNING milestone into runtime state directly via store/internal entry
    const rtEntry = (h1 as unknown as { runtimes: Map<string, { runtime: { commitDurableMutation: (...a: unknown[]) => Promise<void> } }> }).runtimes.get('proj-orphan');
    await rtEntry!.runtime.commitDurableMutation('seed-orph', 'ms-orph-1', 'MILESTONE_UPSERTED', 'controller', {
      milestone: {
        id: 'ms-orph-1',
        title: 'Interrupted task',
        description: '',
        revision: 1,
        state: 'RUNNING',
        dependencyIds: [],
        acceptanceCriteria: [],
        targetChecklistGenerations: {},
      },
    });
    h1.shutdown();

    const h2 = new BackendIpcHandler(appDataRoot);
    const reopen = await h2.handle({ id: 're-1', type: 'PROJECT_REOPEN', projectId: 'proj-orphan' });
    expect(reopen.ok).toBe(true);
    const snap = await h2.handle({ id: 'sn-1', type: 'STATUS_SNAPSHOT', projectId: 'proj-orphan' });
    const msList = ((snap.data as { milestones?: Array<{ id: string; state: string; reviewVerdict?: string }> }).milestones) ?? [];
    const recovered = msList.find((m) => m.id === 'ms-orph-1');
    expect(recovered?.state).toBe('FAILED');
    expect(recovered?.reviewVerdict).toBe('STALE');
    h2.shutdown();
  });
});
