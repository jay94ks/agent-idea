import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FakeClock, type Role } from '@agent-idea/contracts';
import { MemoryStore, RecallEngine } from '@agent-idea/memory';
import {
  composeRolePrompt,
  DEFAULT_ROLE_MODELS,
  FALLBACK_MODELS,
  formatModelCatalogForCoordinator,
  type ModelTurnRequest,
} from '@agent-idea/model-openai';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { ProjectRuntime, FakeEffectAdapter } from '@agent-idea/runtime';
import { SqliteStore, PersistenceWorker } from '@agent-idea/persistence';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { executeLiveToolCall } from '../../apps/backend/src/live-tool-runner.js';
import {
  compactSessionContext,
  estimateInputTokens,
  isSafeCompactionBoundary,
  redactSensitiveText,
  shouldCompactContext,
} from '../../apps/backend/src/session-compactor.js';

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

describe('Session Context Compaction & Adaptive Memory Reflection', () => {
  it('enforces safe tool-call boundaries, token thresholds, and secret redaction', () => {
    const unsafeInput: ModelTurnRequest['input'] = [
      { role: 'user', content: 'Run check' },
      { type: 'function_call', call_id: 'call-1', name: 'workspace.read', arguments: '{"path":"a.ts"}' },
    ];
    expect(isSafeCompactionBoundary(unsafeInput)).toBe(false);

    const safeInput: ModelTurnRequest['input'] = [
      ...unsafeInput,
      { type: 'function_call_output', call_id: 'call-1', output: 'file contents' },
    ];
    expect(isSafeCompactionBoundary(safeInput)).toBe(true);

    const est = estimateInputTokens('System prompt', [], safeInput);
    expect(est).toBeGreaterThan(0);

    expect(
      shouldCompactContext({
        observedInputTokens: 52_000,
        estimatedInputTokens: 1000,
        historyLength: 4,
        workingBudgetTokens: 64_000,
      }),
    ).toBe(true);

    expect(
      shouldCompactContext({
        observedInputTokens: 1000,
        estimatedInputTokens: 1000,
        historyLength: 24,
        workingBudgetTokens: 64_000,
      }),
    ).toBe(true);

    expect(
      shouldCompactContext({
        observedInputTokens: 1000,
        estimatedInputTokens: 1000,
        historyLength: 36,
        workingBudgetTokens: 64_000,
        maxHistoryLength: 120,
      }),
    ).toBe(false);

    expect(
      shouldCompactContext({
        observedInputTokens: 10_000,
        estimatedInputTokens: 10_000,
        historyLength: 6,
        workingBudgetTokens: 64_000,
      }),
    ).toBe(false);

    const redacted = redactSensitiveText('Key sk-1234567890abcdef and Bearer tok_1234567890abcdef');
    expect(redacted).not.toContain('sk-1234567890abcdef');
    expect(redacted).not.toContain('tok_1234567890abcdef');
    expect(redacted).toContain('[REDACTED_API_KEY]');
    expect(redacted).toContain('[REDACTED_TOKEN]');
  });

  it('compacts session context, commits redacted lessons, reflects memories, bumps epoch, and preserves promptCacheKey', async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const roles = new Map<string, Role>([
      ['executor-proj-c1', 'executor'],
      ['reviewer-proj-c1', 'reviewer'],
    ]);
    const store = new MemoryStore('proj-c1', roles);
    const recall = new RecallEngine(store, clock);
    const agentId = 'executor-proj-c1';
    const saved = store.applyPatch({
      id: 'earlier', agentId, baseHead: store.getHead(agentId), contextEpoch: 1, generationVector: {},
      observedThrough: 'initial-lesson',
      operations: [{
        op: 'ADD', targetIds: ['board-check'], sourceRefs: ['prior-test'],
        entry: {
          id: 'board-check', scope: { projectId: 'proj-c1', agentId }, kind: 'procedural',
          content: 'Test Minesweeper corner adjacency', sourceRefs: ['prior-test'], evidenceKind: 'observed',
          confidence: 0.8, significance: 0.75, retentionClass: 'test', createdAt: clock.now() - 1000,
          validity: 'active', applicableWhen: [], counterexamples: [], memoryRevision: 1,
          derivedFromRefs: [], falsificationConditions: [],
        },
      }],
    });
    expect(saved.committed).toBe(true);

    const statusProjection = {
      projectId: 'proj-c1',
      runtimeEpoch: 'epoch-1',
      asOfSeq: 12,
      asOfTime: clock.now(),
      pendingMutationsCount: 0,
      activeChecklists: [
        { id: 'chk-1', subject: 'Implement Minesweeper board engine', generation: 1, state: 'EXEC' },
      ],
      activeMilestones: [{ id: 'ms-1', revision: 1, state: 'RUNNING' }],
      activeBlockers: [],
      touchedFilesSummary: ['game.js'],
      stale: false,
    };

    const p1 = composeRolePrompt({
      role: 'executor',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      statusProjection,
      latestTurn: 'Continue engine implementation',
    });
    const p2 = composeRolePrompt({
      role: 'executor',
      contextEpoch: 2,
      ownershipEpoch: 1,
      generationVector: {},
      statusProjection,
      latestTurn: 'Resume from epoch 2',
    });
    expect(p2.manifest.promptCacheKey).toBe(p1.manifest.promptCacheKey);

    const verboseHistory: ModelTurnRequest['input'] = [
      { role: 'user', content: 'Build the minesweeper core engine ' + 'x'.repeat(2000) },
      { type: 'function_call', call_id: 'c1', name: 'workspace.write', arguments: JSON.stringify({ path: 'game.js', content: 'export const board = []; ' + 'a'.repeat(2000) }) },
      { type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ written: true, note: 'leaked sk-secretvalue1234567890' }) },
      { type: 'function_call', call_id: 'c2', name: 'workspace.write', arguments: JSON.stringify({ path: 'game.test.js', content: 'test("board", () => {}); ' + 'b'.repeat(2000) }) },
      { type: 'function_call_output', call_id: 'c2', output: JSON.stringify({ written: true }) },
    ];

    const unsafe = await compactSessionContext({
      projectId: 'proj-c1',
      sessionId: 'exec-1',
      role: 'executor',
      modelId: 'gpt-6.2-sol',
      currentContextEpoch: 1,
      inputHistory: verboseHistory.slice(0, 2),
      instructions: p1.instructions,
      tools: p1.tools,
      workingDigest: [],
      observedInputTokens: 0,
      triggerReason: 'auto-threshold',
      statusProjection,
      memoryStore: store,
      recallEngine: recall,
      clock,
    });
    expect(unsafe.compacted).toBe(false);

    const res = await compactSessionContext({
      projectId: 'proj-c1',
      sessionId: 'exec-1',
      role: 'executor',
      modelId: 'gpt-6.2-sol',
      currentContextEpoch: 1,
      inputHistory: verboseHistory,
      recallCue: 'Implement Minesweeper board engine',
      instructions: p1.instructions,
      tools: p1.tools,
      workingDigest: ['Turn: init -> Created skeleton'],
      observedInputTokens: 0,
      triggerReason: 'auto-threshold',
      statusProjection,
      memoryStore: store,
      recallEngine: recall,
      clock,
    });
    expect(res.compacted).toBe(true);
    if (!res.compacted) return;

    expect(res.nextContextEpoch).toBe(2);
    expect(res.summary.fromContextEpoch).toBe(1);
    expect(res.summary.toContextEpoch).toBe(2);
    expect(res.summary.tokensAfter).toBeLessThan(res.summary.tokensBefore);
    expect(res.summary.lastCompletedAction).toContain('workspace.write');
    expect(res.summary.lessonsCommitted).toBeGreaterThanOrEqual(1);
    expect(res.summary.recalledMemoryIds).toEqual(['board-check']);
    expect(res.recalledSignals[0]).toMatchObject({ contextEpoch: 2, content: 'Test Minesweeper corner adjacency' });
    expect(res.committedEntries.some(entry => res.summary.recalledMemoryIds.includes(entry.id))).toBe(false);
    expect(JSON.stringify(res.summary)).not.toContain('sk-secretvalue1234567890');
    expect(store.getHead(agentId)).not.toBe(saved.commit!.id);
  });

  it('persists compacted session state and MemoryStore snapshot across BackendIpcHandler restart', async () => {
    const appDataRoot = makeTempDir('agent-idea-compact-data-');
    const targetDir = makeTempDir('agent-idea-compact-proj-');
    mkdirSync(targetDir, { recursive: true });

    const h1 = new BackendIpcHandler(appDataRoot);
    const openRes = await h1.handle({
      id: 'open-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-persist',
      name: 'compact-demo',
      targetDir,
    });
    expect(openRes.ok).toBe(true);

    const chatRes = await h1.handle({
      id: 'chat-1',
      type: 'CHAT_SEND',
      projectId: 'proj-persist',
      text: 'Build a small calculator utility',
    });
    expect(chatRes.ok).toBe(true);

    const compactRes = await h1.handle({
      id: 'cmp-1',
      type: 'SESSION_COMPACT',
      projectId: 'proj-persist',
      sessionId: 'conv-proj-persist',
    });
    expect(compactRes.ok).toBe(true);

    const memPath = join(appDataRoot, 'memory', 'proj-persist.json');
    expect(existsSync(memPath)).toBe(true);
    const memDisk = JSON.parse(readFileSync(memPath, 'utf8')) as {
      projectId: string;
      heads: Record<string, string>;
      entries: unknown[];
    };
    expect(memDisk.projectId).toBe('proj-persist');
    expect(memDisk.heads['conversation-proj-persist']).not.toBe('HEAD_INIT');
    expect(memDisk.entries.length).toBeGreaterThanOrEqual(1);

    // Restart backend against same appDataRoot
    const h2 = new BackendIpcHandler(appDataRoot);
    const appRes = await h2.handle({ id: 'app-1', type: 'GET_APP_SETTINGS' });
    expect((appRes.data as { defaultModel: string }).defaultModel).toBe('gpt-6.2-sol');

    const reopenRes = await h2.handle({
      id: 'reopen-1',
      type: 'PROJECT_REOPEN',
      projectId: 'proj-persist',
    });
    expect(reopenRes.ok).toBe(true);

    const snapRes = await h2.handle({
      id: 'snap-1',
      type: 'STATUS_SNAPSHOT',
      projectId: 'proj-persist',
    });
    expect(snapRes.ok).toBe(true);
    const snap = snapRes.data as {
      sessions: Array<{
        sessionId: string;
        contextEpoch?: number;
        compactionCount?: number;
        lastCompactionSummary?: { fromContextEpoch: number; toContextEpoch: number; lastCompletedAction: string };
      }>;
      memorySummary: {
        heads: Record<string, string>;
        entries: Array<{ id: string }>;
      };
    };

    const conv = snap.sessions.find((s) => s.sessionId === 'conv-proj-persist');
    expect(conv?.contextEpoch).toBe(2);
    expect(conv?.compactionCount).toBe(1);
    expect(conv?.lastCompactionSummary?.fromContextEpoch).toBe(1);
    expect(conv?.lastCompactionSummary?.toContextEpoch).toBe(2);
    expect(snap.memorySummary.heads['conversation-proj-persist']).toBe(
      memDisk.heads['conversation-proj-persist'],
    );
    expect(snap.memorySummary.entries.length).toBeGreaterThanOrEqual(1);
  });

  it('wires GPT-6 role defaults, Coordinator decision guide (pros/cons), milestone sandboxProfile, and session reassignment', async () => {
    const appDataRoot = makeTempDir('agent-idea-defaults-data-');
    const targetDir = makeTempDir('agent-idea-defaults-proj-');
    mkdirSync(targetDir, { recursive: true });

    const handler = new BackendIpcHandler(appDataRoot);
    const appSettings = await handler.handle({ id: 'a1', type: 'GET_APP_SETTINGS' });
    expect((appSettings.data as { roleModels: Record<string, string> }).roleModels).toEqual(DEFAULT_ROLE_MODELS);

    // Coordinator prompt embeds PROJECT_EFFECTIVE_DEFAULTS and MODEL_CATALOG_DECISION_GUIDE in the stable cacheable prefix
    const guide = formatModelCatalogForCoordinator(FALLBACK_MODELS);
    const defaultsCfg = {
      defaultModel: 'gpt-6.2-sol',
      roleModels: DEFAULT_ROLE_MODELS,
      executionMode: 'RESTRICTED',
      sandboxBackend: 'auto',
      allowNetwork: false,
      sessionCompactThresholdTokens: 64_000,
    };
    const pWithGuide1 = composeRolePrompt({
      role: 'coordinator',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      latestTurn: 'Plan milestones',
      effectiveDefaults: defaultsCfg,
      coordinatorModelGuide: guide,
    });
    const pWithGuide2 = composeRolePrompt({
      role: 'coordinator',
      contextEpoch: 2,
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 2 },
      latestTurn: 'Replan affected milestone',
      effectiveDefaults: defaultsCfg,
      coordinatorModelGuide: [...guide].reverse(),
    });
    expect(pWithGuide2.manifest.promptCacheKey).toBe(pWithGuide1.manifest.promptCacheKey);
    const guideData = pWithGuide1.suffixMessages[0];
    expect(guideData?.role).toBe('user');
    expect(guideData?.content).toContain('PROJECT_EFFECTIVE_DEFAULTS');
    expect(guideData?.content).toContain('MODEL_CATALOG_DECISION_GUIDE');
    expect(guideData?.content).toContain('strengths');
    expect(guideData?.content).toContain('tradeoffs');
    expect(guideData).toEqual(pWithGuide2.suffixMessages[0]);

    // plan.propose stores assignedModel, modelSelectionRationale, and sandboxProfile
    const clock = new FakeClock(1_700_000_000_000);
    const store = new SqliteStore(join(appDataRoot, 'plan-test.db'));
    const persistence = new PersistenceWorker(store, clock);
    const runtime = new ProjectRuntime('proj-plan', 'ep-1', clock, store, persistence, new FakeEffectAdapter(), {
      applicationMaxTokens: 500_000,
      safetyControlReservedTokens: 50_000,
      maxTotalConcurrency: 4,
      maxWorkConcurrency: 3,
      reservedControlPermits: 1,
      maxActiveSessions: 8,
    });
    const registry = new CapabilityRegistry();
    const skillManager = new SkillManager(registry);
    const planRes = await executeLiveToolCall(
      {
        projectId: 'proj-plan',
        sessionId: 'coord-proj-plan',
        role: 'coordinator',
        workspaceRoot: targetDir,
        effectiveMode: 'RESTRICTED',
        runtime,
        registry,
        skillManager,
        clock,
      },
      {
        callId: 'call-plan-1',
        name: 'plan.propose',
        argumentsJson: '{}',
        parsedArguments: {
          proposal: {
            milestones: [
              {
                id: 'ms-ui',
                title: 'UI Layer',
                description: 'Build UI',
                assignedModel: 'gpt-6.1-terra',
                modelSelectionRationale: 'Fast visual reasoning for UI work',
                sandboxProfile: {
                  backend: 'docker',
                  allowNetwork: false,
                  blastRadiusNote: 'Contain accidental writes inside container',
                },
              },
            ],
          },
        },
      },
    );
    expect(planRes.ok).toBe(true);
    const ms = runtime.getState().milestones['ms-ui'];
    expect(ms?.assignedModel).toBe('gpt-6.1-terra');
    expect(ms?.modelSelectionRationale).toContain('visual reasoning');
    expect(ms?.sandboxProfile).toEqual({
      backend: 'docker',
      allowNetwork: false,
      blastRadiusNote: 'Contain accidental writes inside container',
    });

    // SESSIONS_REASSIGN_DEFAULT_MODELS reassigns active sessions to GPT-6 role defaults
    await handler.handle({
      id: 'open-d1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-defaults',
      name: 'defaults-demo',
      targetDir,
    });
    const reassignRes = await handler.handle({
      id: 're-1',
      type: 'SESSIONS_REASSIGN_DEFAULT_MODELS',
      projectId: 'proj-defaults',
    });
    expect(reassignRes.ok).toBe(true);
    const sessions = (reassignRes.data as { sessions: Array<{ role: string; modelId: string; modelSource: string }> }).sessions;
    expect(sessions.find((s) => s.role === 'conversation')?.modelId).toBe('gpt-6-luna');
    expect(sessions.find((s) => s.role === 'coordinator')?.modelId).toBe('gpt-6.3-astra');
  });
});
