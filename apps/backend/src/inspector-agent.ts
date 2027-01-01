import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { Clock } from '@agent-idea/contracts';
import {
  providerForModel,
  renderPromptSections,
  type ModelTurnRequest,
  type ToolCallItem,
  type ToolDefinition,
} from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { ToolGateway } from '@agent-idea/workspace';

export interface InspectorFinding {
  title: string;
  severity: 'info' | 'warn' | 'critical';
  detail: string;
  suggestedAction: string;
}

export interface InspectorChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  steps?: Array<{ label: string; status: 'done' | 'failed'; summary?: string }>;
  findings?: InspectorFinding[];
  timestamp: number;
}

export interface InspectorEscalationRecord {
  id: string;
  title: string;
  summary: string;
  suggestedActions: string[];
  relatedIds: string[];
  docRef: string;
  status: 'QUEUED' | 'DELIVERED_TO_COORDINATOR';
  coordinatorReplyPreview?: string;
  createdAt: number;
}

export interface InspectorSessionMeta {
  modelId?: string;
  totalInputTokens: number;
  totalCachedTokens: number;
  cacheHitRatePct: number;
  turns: number;
}

export interface InspectorHealthSnapshot {
  totalSessions: number;
  runningCount: number;
  warmIdleCount: number;
  archivedCount: number;
  avgCacheHitPct: number;
  totalCachedTokens: number;
  totalInputTokens: number;
  openChecklists: number;
  blockedMilestones: string[];
  failedMilestones: string[];
  recentToolErrors: Array<{ sessionId: string; seq: number; title: string; summary: string }>;
  anomalies: Array<{
    severity: 'warn' | 'critical' | 'info';
    code: string;
    message: string;
    relatedId?: string;
  }>;
}

export interface InspectorSessionLike {
  sessionId: string;
  role: string;
  state: string;
  archived: boolean;
  modelId: string;
  reuseCount?: number;
  totalInputTokens?: number;
  totalCachedTokens?: number;
  cacheHitRatePct?: number;
  contextEpoch?: number;
  compactionCount?: number;
  sandboxProfile?: { backend: string; allowNetwork: boolean; blastRadiusNote?: string };
  events: Array<{
    seq: number;
    kind: string;
    title: string;
    summary: string;
    detail?: unknown;
    timestamp: number;
  }>;
}

export interface InspectorAgentContext {
  projectConventions?: string;
  currentConventions?: () => string | undefined;
  projectId: string;
  workspaceRoot: string;
  executionMode: string;
  reportLanguage: string;
  reportLanguageLabel: string;
  thinkInEnglish: boolean;
  modelId: string;
  openAiApiKey: string | null;
  anthropicApiKey?: string | null;
  xaiApiKey?: string | null;
  runtime: ProjectRuntime;
  clock: Clock;
  sessions: InspectorSessionLike[];
  memorySummary: {
    validityEpoch: number;
    totalCount?: number;
    countsByKind?: Record<string, number>;
    countsByValidity?: Record<string, number>;
    entries: Array<{ id: string; kind: string; content: string; validity: string; sourceRefs: string[] }>;
    recentSignals: Array<{ id: string; type: string; content: string; sourceRefs: string[] }>;
  };
  priorMessages: InspectorChatMessage[];
  focusContext?: string;
  userText: string;
}

/**
 * Strictly read-only diagnostic tools for the non-participating Inspector session (INV-01 / INV-07 / INV-08).
 * Zero write, exec, plan, verdict, or report mutation capabilities are exposed.
 */
export const INSPECTOR_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    name: 'inspect.runtime_health',
    description: 'Read live runtime health summary, anomaly flags, stopped state, safety epoch, and cache totals',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'inspect.sessions',
    description: 'List all project sessions with state, model, reuse count, prompt cache hit rate, context epoch, and last event',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'inspect.session_events',
    description: 'Read timeline events (including structured detail) for a specific session',
    parameters: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        kind: { type: 'string' },
        limit: { type: 'number' },
        offset: { type: 'number' },
      },
      required: ['sessionId'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'inspect.checklists_and_milestones',
    description: 'Read all checklists and milestones including dependencies, verdicts, and assigned sessions',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'inspect.memory',
    description: 'Read categorized adaptive memory summary, counts by kind/validity, recent entries, and cognitive signals',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'inspect.documents_list',
    description: 'List read-only checklist, handoff, diagnostic, report, and workspace files',
    parameters: { type: 'object', properties: { prefix: { type: 'string' } }, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'inspect.document_read',
    description: 'Read a specific document or workspace file strictly read-only',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
      additionalProperties: false,
    },
  },
];

export function computeInspectorHealth(params: {
  runtime: ProjectRuntime;
  sessions: InspectorSessionLike[];
  executionMode: string;
}): InspectorHealthSnapshot {
  const st = params.runtime.getState();
  const runningCount = params.sessions.filter((s) => !s.archived && s.state === 'RUNNING').length;
  const warmIdleCount = params.sessions.filter(
    (s) => !s.archived && (s.state === 'IDLE' || s.state === 'WAITING'),
  ).length;
  const archivedCount = params.sessions.filter((s) => s.archived).length;

  let totalIn = 0;
  let totalCached = 0;
  const recentToolErrors: Array<{ sessionId: string; seq: number; title: string; summary: string }> = [];
  const anomalies: InspectorHealthSnapshot['anomalies'] = [];

  for (const s of params.sessions) {
    totalIn += s.totalInputTokens ?? 0;
    totalCached += s.totalCachedTokens ?? 0;
    if ((s.totalInputTokens ?? 0) >= 25_000 && (s.cacheHitRatePct ?? 0) < 30) {
      anomalies.push({
        severity: 'warn',
        code: 'LOW_CACHE_HIT_RATE',
        message: `${s.sessionId} has ${s.cacheHitRatePct ?? 0}% cache hit rate across ${(s.totalInputTokens ?? 0).toLocaleString()} input tokens.`,
        relatedId: s.sessionId,
      });
    }
    for (const ev of s.events.slice(-20)) {
      if (/error|blocked|enoent|denied|failed/i.test(`${ev.title} ${ev.summary}`)) {
        recentToolErrors.push({
          sessionId: s.sessionId,
          seq: ev.seq,
          title: ev.title,
          summary: ev.summary.slice(0, 180),
        });
      }
    }
  }

  const checklists = Object.values(st.checklists);
  const openChecklists = checklists.filter(
    (c) => c.state !== 'DONE' && c.state !== 'CANCELLED' && c.state !== 'ARCHIVED',
  ).length;
  const milestones = Object.values(st.milestones);
  const blockedMilestones = milestones.filter((m) => m.state === 'BLOCKED').map((m) => m.id);
  const failedMilestones = milestones.filter((m) => m.state === 'FAILED').map((m) => m.id);

  if (st.stoppedScopes.includes('*')) {
    anomalies.push({
      severity: 'critical',
      code: 'PROJECT_STOPPED',
      message: `Project is STOPPED (safetyEpoch=${st.safetyEpoch}). Resume required before pipeline execution.`,
    });
  }
  for (const mid of blockedMilestones) {
    anomalies.push({
      severity: 'critical',
      code: 'MILESTONE_BLOCKED',
      message: `Milestone ${mid} is BLOCKED.`,
      relatedId: mid,
    });
  }
  for (const mid of failedMilestones) {
    anomalies.push({
      severity: 'warn',
      code: 'MILESTONE_FAILED',
      message: `Milestone ${mid} is FAILED and needs corrective review or superseding.`,
      relatedId: mid,
    });
  }
  if (params.executionMode === 'RESTRICTED' && openChecklists > 0) {
    anomalies.push({
      severity: 'info',
      code: 'RESTRICTED_MODE',
      message: 'Project runs in RESTRICTED mode (shell/test commands via workspace_exec are disabled).',
    });
  }
  if (recentToolErrors.length > 0) {
    anomalies.push({
      severity: 'warn',
      code: 'RECENT_TOOL_ERRORS',
      message: `Detected ${recentToolErrors.length} recent error/blocked event(s) across session logs.`,
      relatedId: recentToolErrors[0]?.sessionId,
    });
  }

  return {
    totalSessions: params.sessions.length,
    runningCount,
    warmIdleCount,
    archivedCount,
    avgCacheHitPct: totalIn > 0 ? Math.round((totalCached / totalIn) * 100) : 0,
    totalCachedTokens: totalCached,
    totalInputTokens: totalIn,
    openChecklists,
    blockedMilestones,
    failedMilestones,
    recentToolErrors: recentToolErrors.slice(-12).reverse(),
    anomalies,
  };
}

function listWorkspaceFilesReadOnly(workspaceRoot: string, prefix?: string): string[] {
  const results: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || !existsSync(dir)) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules') continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        results.push(relative(workspaceRoot, full).replace(/\\/g, '/'));
      }
    }
  };
  walk(workspaceRoot, 0);
  const norm = (prefix ?? '').trim().toLowerCase();
  return results.filter((p) => (!norm ? true : p.toLowerCase().includes(norm))).sort();
}

function executeInspectorTool(
  ctx: InspectorAgentContext,
  call: ToolCallItem,
): { ok: boolean; output: string; summary: string } {
  const args = (call.parsedArguments ?? {}) as Record<string, unknown>;
  try {
    if (call.name === 'inspect.runtime_health') {
      const health = computeInspectorHealth({
        runtime: ctx.runtime,
        sessions: ctx.sessions,
        executionMode: ctx.executionMode,
      });
      const st = ctx.runtime.getState();
      return {
        ok: true,
        output: JSON.stringify({
          health,
          executionMode: ctx.executionMode,
          reportLanguage: ctx.reportLanguage,
          thinkInEnglish: ctx.thinkInEnglish,
          safetyEpoch: st.safetyEpoch,
          stoppedScopes: st.stoppedScopes,
          journalSeq: ctx.runtime.getStatusProjection().asOfSeq,
        }),
        summary: `Health checked (${health.anomalies.length} anomalies)`,
      };
    }

    if (call.name === 'inspect.sessions') {
      const list = ctx.sessions.map((s) => ({
        sessionId: s.sessionId,
        role: s.role,
        state: s.state,
        archived: s.archived,
        modelId: s.modelId,
        reuseCount: s.reuseCount ?? 1,
        cacheHitRatePct: s.cacheHitRatePct ?? 0,
        totalInputTokens: s.totalInputTokens ?? 0,
        totalCachedTokens: s.totalCachedTokens ?? 0,
        contextEpoch: s.contextEpoch ?? 1,
        compactionCount: s.compactionCount ?? 0,
        sandboxProfile: s.sandboxProfile,
        eventsCount: s.events.length,
        lastEvent: s.events[s.events.length - 1]
          ? {
              seq: s.events[s.events.length - 1]!.seq,
              kind: s.events[s.events.length - 1]!.kind,
              title: s.events[s.events.length - 1]!.title,
            }
          : null,
      }));
      return {
        ok: true,
        output: JSON.stringify({ sessions: list }),
        summary: `Inspected ${list.length} session(s)`,
      };
    }

    if (call.name === 'inspect.session_events') {
      const sid = String(args.sessionId ?? '');
      const sess = ctx.sessions.find((s) => s.sessionId === sid);
      if (!sess) {
        return {
          ok: false,
          output: JSON.stringify({ error: 'SESSION_NOT_FOUND', sessionId: sid }),
          summary: `Session not found: ${sid}`,
        };
      }
      const kindFilter = typeof args.kind === 'string' && args.kind !== 'ALL' ? args.kind.toUpperCase() : '';
      const filtered = kindFilter ? sess.events.filter((e) => e.kind.toUpperCase() === kindFilter) : sess.events;
      const limit = Math.min(40, Math.max(1, Number(args.limit) || 20));
      const offset = Math.max(0, Number(args.offset) || Math.max(0, filtered.length - limit));
      const slice = filtered.slice(offset, offset + limit);
      return {
        ok: true,
        output: JSON.stringify({ sessionId: sid, total: filtered.length, offset, events: slice }),
        summary: `Read ${slice.length}/${filtered.length} events from ${sid}`,
      };
    }

    if (call.name === 'inspect.checklists_and_milestones') {
      const st = ctx.runtime.getState();
      return {
        ok: true,
        output: JSON.stringify({
          checklists: Object.values(st.checklists),
          milestones: Object.values(st.milestones),
        }),
        summary: `Read ${Object.keys(st.checklists).length} checklists, ${Object.keys(st.milestones).length} milestones`,
      };
    }

    if (call.name === 'inspect.memory') {
      return {
        ok: true,
        output: JSON.stringify({
          ...ctx.memorySummary,
          entries: ctx.memorySummary.entries.slice(-20),
        }),
        summary: `Read memory (${ctx.memorySummary.totalCount ?? ctx.memorySummary.entries.length} entries)`,
      };
    }

    if (call.name === 'inspect.documents_list') {
      const files = listWorkspaceFilesReadOnly(
        ctx.workspaceRoot,
        typeof args.prefix === 'string' ? args.prefix : undefined,
      );
      return {
        ok: true,
        output: JSON.stringify({ files }),
        summary: `Listed ${files.length} workspace/doc file(s)`,
      };
    }

    if (call.name === 'inspect.document_read') {
      const rawPath = String(args.path ?? '').trim();
      const base = basename(rawPath);
      const candidates = [
        rawPath,
        `.agent-idea/docs/checklists/${base}`,
        `.agent-idea/docs/handoffs/${base}`,
        `.agent-idea/docs/reports/${base}`,
        `.agent-idea/docs/diagnostics/${base}`,
        base,
      ].filter((c, i, arr) => c && arr.indexOf(c) === i);
      const hit = candidates.find((c) => existsSync(join(ctx.workspaceRoot, c)));
      if (!hit) {
        return {
          ok: false,
          output: JSON.stringify({ error: 'DOCUMENT_NOT_FOUND', requested: rawPath }),
          summary: `Document not found: ${rawPath}`,
        };
      }
      const gw = new ToolGateway();
      const grant = {
        projectId: ctx.projectId,
        sessionId: `inspector-${ctx.projectId}`,
        role: 'reviewer' as const,
        executionMode: 'RESTRICTED' as const,
        ownershipEpoch: 1,
        safetyEpoch: ctx.runtime.getState().safetyEpoch,
        workspaceRoot: ctx.workspaceRoot,
        writable: false,
        fenceValid: true,
        activeGrantIds: new Set(['read']),
      };
      const text = gw.readWorkspaceFile(grant, hit);
      return {
        ok: true,
        output: text.slice(0, 8000),
        summary: `Read ${hit} (read-only)`,
      };
    }

    return {
      ok: false,
      output: JSON.stringify({ error: `READONLY_INSPECTOR_TOOL_DENIED:${call.name}` }),
      summary: `Denied tool ${call.name}`,
    };
  } catch (err) {
    return {
      ok: false,
      output: JSON.stringify({ error: err instanceof Error ? err.message : 'INSPECTOR_TOOL_ERROR' }),
      summary: `Tool error: ${call.name}`,
    };
  }
}

export async function runInspectorChatTurn(ctx: InspectorAgentContext): Promise<{
  message: InspectorChatMessage;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  promptCacheKey: string;
}> {
  const health = computeInspectorHealth({
    runtime: ctx.runtime,
    sessions: ctx.sessions,
    executionMode: ctx.executionMode,
  });

  const thinkDirective = ctx.thinkInEnglish
    ? `Think in English internally, call tools in English, and write your user-facing diagnostic explanation in ${ctx.reportLanguageLabel} (${ctx.reportLanguage}).`
    : `Write your diagnostic explanation in ${ctx.reportLanguageLabel} (${ctx.reportLanguage}).`;

  const instructions = renderPromptSections([
    {
      id: '01',
      heading: 'INSPECTOR_ROLE',
      body: 'You are the dedicated NON-PARTICIPATING, READ-ONLY Inspector Diagnostic Session for AgentIdea. Your purpose is to investigate how the project sessions are running, diagnose root causes of errors, stalls, low cache hit rates, blocked milestones, or missing artifacts, and propose concrete improvements the user can optionally forward to the Coordinator session.',
    },
    {
      id: '02',
      heading: 'READ_ONLY_INVARIANTS',
      body: 'You do NOT participate in the project pipeline, you cannot edit files, run commands, submit plans, approve reviews, or modify binding user intent (INV-01, INV-07, INV-08).',
    },
    {
      id: '03',
      heading: 'LANGUAGE_POLICY',
      body: thinkDirective,
    },
    {
      id: '04',
      heading: 'TOOLING_AND_REPORTING_RULES',
      body: [
        '- Always inspect concrete runtime data via your `inspect.*` tools before drawing conclusions.',
        '- Cite exact sessionIds, event seq numbers, milestone IDs, checklist IDs, cache metrics, and file paths.',
        '- Format your diagnostic reply in clean GitHub-Flavored Markdown (clear `##`/`###` headings, GFM summary tables for metrics/anomalies, inline code for identifiers/paths, and bulleted actionable recommendations ready to forward to the Coordinator).',
      ].join('\n'),
    },
  ]);

  let guidance = ctx.projectConventions;
  const cacheKey = () => 'inspector:' + createHash('sha256').update(instructions).update(JSON.stringify(INSPECTOR_TOOLS))
    .update(guidance ?? '').digest('hex').slice(0, 32);
  let promptCacheKey = cacheKey();

  if (!ctx.openAiApiKey && !ctx.anthropicApiKey && !ctx.xaiApiKey) {
    const lines: string[] = [];
    if (ctx.reportLanguage === 'ko') {
      lines.push(`### 런타임 진단 요약 (읽기 전용 오프라인 분석)`);
      lines.push('');
      lines.push('| 항목 | 수치 / 상태 |');
      lines.push('|---|---|');
      lines.push(`| 세션 현황 | 총 **${health.totalSessions}**개 (실행 중 ${health.runningCount}, 웜 대기 ${health.warmIdleCount}, 보관 ${health.archivedCount}) |`);
      lines.push(`| 프롬프트 캐시 적중률 | **${health.avgCacheHitPct}%** (\`${health.totalCachedTokens.toLocaleString()} / ${health.totalInputTokens.toLocaleString()}\` tok) |`);
      lines.push(`| 열린 체크리스트 | **${health.openChecklists}**개 |`);
      lines.push(`| 차단 / 실패 마일스톤 | ${health.blockedMilestones.join(', ') || '없음'} / ${health.failedMilestones.join(', ') || '없음'} |`);
      if (health.anomalies.length > 0) {
        lines.push(`\n#### 감지된 이상 징후 (${health.anomalies.length}건)`);
        lines.push('| 심각도 | 코드 | 설명 |');
        lines.push('|---|---|---|');
        for (const a of health.anomalies) {
          lines.push(`| **${a.severity.toUpperCase()}** | \`${a.code}\` | ${a.message} |`);
        }
      }
      if (health.recentToolErrors.length > 0) {
        lines.push(`\n#### 최근 오류 / 차단 이벤트`);
        for (const e of health.recentToolErrors.slice(0, 5)) {
          lines.push(`- \`${e.sessionId}#${e.seq}\` **${e.title}**: ${e.summary}`);
        }
      }
      lines.push(`\n#### 권장 조치 (코디네이터 전달 가능)`);
      lines.push(
        health.blockedMilestones.length > 0
          ? `- 차단된 마일스톤(\`${health.blockedMilestones.join(', ')}\`)을 새 실행 계획으로 대체하거나 의존성을 해소하세요.`
          : `- 현재 치명적 차단 마일스톤은 없습니다. 필요 시 코디네이터에 점검 결과를 전달하세요.`,
      );
    } else {
      lines.push(`### Runtime Diagnostic Summary (Read-Only Deterministic Mode)`);
      lines.push('');
      lines.push('| Metric | Value |');
      lines.push('|---|---|');
      lines.push(`| Sessions | **${health.totalSessions}** total (${health.runningCount} running, ${health.warmIdleCount} warm idle, ${health.archivedCount} archived) |`);
      lines.push(`| Avg Prompt Cache Hit Rate | **${health.avgCacheHitPct}%** (\`${health.totalCachedTokens.toLocaleString()} / ${health.totalInputTokens.toLocaleString()}\` tok) |`);
      lines.push(`| Open Checklists | **${health.openChecklists}** |`);
      lines.push(`| Blocked / Failed Milestones | ${health.blockedMilestones.join(', ') || 'none'} / ${health.failedMilestones.join(', ') || 'none'} |`);
      if (health.anomalies.length > 0) {
        lines.push(`\n#### Detected Anomalies (${health.anomalies.length})`);
        lines.push('| Severity | Code | Message |');
        lines.push('|---|---|---|');
        for (const a of health.anomalies) {
          lines.push(`| **${a.severity.toUpperCase()}** | \`${a.code}\` | ${a.message} |`);
        }
      }
      if (health.recentToolErrors.length > 0) {
        lines.push(`\n#### Recent Error / Blocked Events`);
        for (const e of health.recentToolErrors.slice(0, 5)) {
          lines.push(`- \`${e.sessionId}#${e.seq}\` **${e.title}**: ${e.summary}`);
        }
      }
    }

    return {
      message: {
        id: `insp-a-${ctx.clock.now()}`,
        role: 'assistant',
        text: lines.join('\n'),
        steps: [
          { label: 'inspect.runtime_health', status: 'done', summary: `${health.anomalies.length} anomalies` },
          { label: 'inspect.sessions', status: 'done', summary: `${health.totalSessions} sessions` },
        ],
        findings: health.anomalies.map((a) => ({
          title: a.code,
          severity: a.severity,
          detail: a.message,
          suggestedAction: `Review ${a.relatedId ?? 'project state'} and plan corrective action.`,
        })),
        timestamp: ctx.clock.now(),
      },
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      promptCacheKey,
    };
  }

  const provider = providerForModel(ctx.modelId, ctx);
  const buildInput = (resume: boolean): ModelTurnRequest['input'] => [
    ...(guidance ? [{ role: 'user' as const, content: guidance }] : []),
    ...(resume ? [] : ctx.priorMessages.slice(-10)).map((m) => ({
      role: m.role,
      content: m.text.slice(0, 1400),
    })),
    {
      role: 'developer',
      content: `LIVE_HEALTH_SNAPSHOT:\n${JSON.stringify(health)}${ctx.focusContext ? `\nFOCUS_CONTEXT: ${ctx.focusContext}` : ''}`,
    },
    {
      role: 'user',
      content: ctx.userText,
    },
  ];

  const steps: Array<{ label: string; status: 'done' | 'failed'; summary?: string }> = [];
  let replyText = '';
  let totalInputTokens = 0;
  let totalCachedTokens = 0;
  let totalOutputTokens = 0;
  const maxRounds = 8;
  let inputHistory = buildInput(false);
  const refresh = () => {
    if (!ctx.currentConventions) return;
    const next = ctx.currentConventions();
    if (next === guidance) return;
    guidance = next;
    promptCacheKey = cacheKey();
    inputHistory = buildInput(true);
    inputHistory.push({ role: 'user', content: 'Project conventions changed. Continue this diagnostic under the current scope. Completed checks: ' +
      JSON.stringify(steps.map(s => [s.label, s.status])) });
  };

  for (let round = 0; round < maxRounds; round++) {
    refresh();
    let roundText = '';
    let toolCalls: ToolCallItem[] = [];
    for await (const ev of provider.runTurn(
      {
        model: ctx.modelId,
        instructions,
        input: inputHistory,
        tools: INSPECTOR_TOOLS,
        promptCacheKey,
        store: false,
      },
      new AbortController().signal,
    )) {
      if (ev.type === 'usage') {
        totalInputTokens += ev.inputTokens;
        totalCachedTokens += ev.cachedTokens;
        totalOutputTokens += ev.outputTokens;
      } else if (ev.type === 'completed') {
        roundText = ev.outputText;
        toolCalls = ev.toolCalls;
      } else if (ev.type === 'error' || ev.type === 'incomplete') {
        return {
          message: {
            id: `insp-err-${ctx.clock.now()}`,
            role: 'assistant',
            text: ev.type === 'incomplete' ? 'Inspector response incomplete' : `Inspector diagnostic error: ${ev.code}: ${ev.message}`,
            steps,
            timestamp: ctx.clock.now(),
          },
          inputTokens: totalInputTokens,
          cachedTokens: totalCachedTokens,
          outputTokens: totalOutputTokens,
          promptCacheKey,
        };
      }
    }

    if (toolCalls.length === 0) {
      replyText = roundText.trim();
      break;
    }

    for (const call of toolCalls) {
      inputHistory.push({
        type: 'function_call',
        call_id: call.callId,
        name: call.name,
        arguments: call.argumentsJson,
      });
      const res = executeInspectorTool(ctx, call);
      steps.push({ label: call.name, status: res.ok ? 'done' : 'failed', summary: res.summary });
      inputHistory.push({
        type: 'function_call_output',
        call_id: call.callId,
        output: res.output,
      });
    }
  }

  if (!replyText) {
    refresh();
    inputHistory.push({
      role: 'developer',
      content: 'Tool round limit reached. Do not call any more tools. Provide your concise diagnostic report and recommendations now.',
    });
    for await (const ev of provider.runTurn(
      {
        model: ctx.modelId,
        instructions,
        input: inputHistory,
        tools: INSPECTOR_TOOLS,
        toolChoiceNone: true,
        promptCacheKey,
        store: false,
      },
      new AbortController().signal,
    )) {
      if (ev.type === 'usage') {
        totalInputTokens += ev.inputTokens;
        totalCachedTokens += ev.cachedTokens;
        totalOutputTokens += ev.outputTokens;
      } else if (ev.type === 'completed' && ev.outputText.trim()) {
        replyText = ev.outputText.trim();
      }
    }
  }

  return {
    message: {
      id: `insp-a-${ctx.clock.now()}`,
      role: 'assistant',
      text: replyText || 'Diagnostic inspection completed with no additional findings.',
      steps,
      timestamp: ctx.clock.now(),
    },
    inputTokens: totalInputTokens,
    cachedTokens: totalCachedTokens,
    outputTokens: totalOutputTokens,
    promptCacheKey,
  };
}
