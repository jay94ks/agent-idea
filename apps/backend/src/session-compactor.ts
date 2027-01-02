import type { Clock, Role, StatusProjection } from '@agent-idea/contracts';
import { selectReminders } from './task-recall.js';
import {
  type CognitiveSignal,
  type MemoryEntry,
  type MemoryStore,
  type RecallEngine,
} from '@agent-idea/memory';
import {
  type ModelTurnRequest,
  providerForModel,
  type ToolDefinition,
} from '@agent-idea/model-openai';

export interface SessionCompactionSummary {
  compactedAt: number;
  fromContextEpoch: number;
  toContextEpoch: number;
  tokensBefore: number;
  tokensAfter: number;
  triggerReason: 'auto-threshold' | 'round-limit' | 'turn-boundary' | 'manual' | 'guidance-change';
  lastCompletedAction: string;
  completedWork: string[];
  pendingNextSteps: string[];
  openRisksOrBlockers: string[];
  lessonsCommitted: number;
  recalledMemoryIds: string[];
  recalledMemoryHighlights: string[];
}

export interface CompactSessionParams {
  projectId: string;
  sessionId: string;
  role: Role;
  modelId: string;
  currentContextEpoch: number;
  inputHistory: ModelTurnRequest['input'];
  /** Current brief, delivered user references and bounded write receipts, independent of the summarizer. */
  executorContext?: ModelTurnRequest['input'];
  /** Opt-in planning context. Never persist the Explorer brief or its raw reply. */
  planningContext?: ModelTurnRequest['input'];
  /** Current review/report brief and controller observations. Never summarize them into long-term memory. */
  reconciliationContext?: ModelTurnRequest['input'];
  /** Recent controller-observed tool names and outcomes only, with no arguments or outputs. */
  observedActions?: readonly string[];
  /** Reject advice contradicting a controller-observed event for the current turn. */
  conflictsWithEvidence?: (text: string) => boolean;
  /** Current wave's controller-observed Executor calls, independent of Reviewer prose. */
  reviewToolEvidence?: string;
  projectConventions?: string;
  instructions: string;
  tools: ToolDefinition[];
  workingDigest: string[];
  observedInputTokens: number;
  triggerReason: SessionCompactionSummary['triggerReason'];
  statusProjection: StatusProjection;
  memoryStore: MemoryStore;
  recallEngine: RecallEngine;
  recallCue?: string;
  clock: Clock;
  openAiApiKey?: string | null;
  anthropicApiKey?: string | null;
  xaiApiKey?: string | null;
  summarizerModelId?: string;
  /** Automatic compaction belongs to the active role turn. Manual compaction is independent. */
  signal?: AbortSignal;
}

export type CompactSessionResult =
  | {
      compacted: false;
      reason: 'UNSAFE_TOOL_CALL_BOUNDARY' | 'ABORTED';
    }
  | {
      compacted: true;
      summary: SessionCompactionSummary;
      rebuiltInput: ModelTurnRequest['input'];
      nextContextEpoch: number;
      committedEntries: MemoryEntry[];
      recalledSignals: CognitiveSignal[];
    };

export function redactSensitiveText(text: string): string {
  return text
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [REDACTED_TOKEN]');
}

function serializeInputItem(item: ModelTurnRequest['input'][number]): string {
  if ('type' in item) {
    if (item.type === 'function_call') {
      return `CALL ${item.name}(${item.arguments})`;
    }
    if (item.type === 'function_call_output') {
      return `RESULT[${item.call_id}]: ${item.output}`;
    }
  }
  const msg = item as { role?: string; content?: unknown };
  if (typeof msg.content === 'string') {
    return `${msg.role ?? 'msg'}: ${msg.content}`;
  }
  if (Array.isArray(msg.content)) {
    const parts = msg.content.map((p) => {
      const rec = p as { type?: string; text?: string; filename?: string };
      if (rec.type === 'input_text' && typeof rec.text === 'string') return rec.text;
      if (rec.type === 'input_image') return '[image attachment]';
      if (rec.type === 'input_file') return `[file: ${rec.filename ?? 'attachment'}]`;
      return '';
    });
    return `${msg.role ?? 'msg'}: ${parts.filter(Boolean).join(' ')}`;
  }
  return '';
}

// Keep workspace bodies, patch text, research queries, code and raw outputs out of both the
// summarizer and its deterministic fallback. Actual receipts are restored directly
// from the active context and must not become reusable lessons for a different assignment.
function scopedSummaryHistory(input: ModelTurnRequest['input'], reconciliation: boolean) {
  const privateCalls = new Set<string>();
  for (const item of input) {
    if ('type' in item && item.type === 'function_call' &&
        ['workspace.read', 'workspace.write', 'documents.read', 'documents.write', 'report.submit',
          'builtin.apply_patch', 'builtin.web_search', 'builtin.code_interpreter', 'explorer.consult', 'dice.roll'].includes(item.name)) privateCalls.add(item.call_id);
  }
  return input.filter(item => 'type' in item ? !privateCalls.has(item.call_id)
    : !(typeof item.content === 'string' && (
      item.content.startsWith('WORKSPACE_CHANGE_RECEIPT:\n') || item.content.startsWith('RESEARCH_TOOL_EVIDENCE\n') ||
      item.content.startsWith('RESEARCH_OBSERVATIONS\n') || item.content.startsWith('REPORT_EVIDENCE\n') ||
      item.content.startsWith('SEARCH_REFERENCE_MATCHES\n') || item.content.startsWith('EXPLORER_ADVICE\n') ||
      item.content.startsWith('DICE_RESULTS ') ||
      (reconciliation && item.content.startsWith('WORKING_CONTEXT:\n')))));
}

export function estimateInputTokens(
  instructions: string,
  tools: unknown[],
  input: ModelTurnRequest['input'],
): number {
  let chars = instructions.length;
  try {
    chars += JSON.stringify(tools).length;
  } catch {
    // Ignore non-serializable tools
  }
  for (const item of input) {
    chars += serializeInputItem(item).length;
  }
  return Math.ceil(chars / 3.5);
}

export function isSafeCompactionBoundary(input: ModelTurnRequest['input']): boolean {
  const openCalls = new Set<string>();
  for (const item of input) {
    if ('type' in item) {
      if (item.type === 'function_call' && item.call_id) {
        openCalls.add(item.call_id);
      } else if (item.type === 'function_call_output' && item.call_id) {
        openCalls.delete(item.call_id);
      }
    }
  }
  return openCalls.size === 0;
}

export function shouldCompactContext(params: {
  observedInputTokens: number;
  estimatedInputTokens: number;
  historyLength: number;
  workingBudgetTokens: number;
  triggerRatio?: number;
  maxHistoryLength?: number;
}): boolean {
  const effectiveTokens = Math.max(params.observedInputTokens, params.estimatedInputTokens);
  const ratio = params.triggerRatio ?? 0.8;
  const threshold = Math.max(1, Math.floor(params.workingBudgetTokens * ratio));
  const maxLen = params.maxHistoryLength ?? 24;
  return effectiveTokens >= threshold || params.historyLength >= maxLen;
}

interface ExtractedSummary {
  lastCompletedAction: string;
  completedWork: string[];
  pendingNextSteps: string[];
  openRisksOrBlockers: string[];
  lessons: Array<{
    kind: MemoryEntry['kind'];
    content: string;
    sourceRefs: string[];
    applicableWhen: string[];
  }>;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1]! : trimmed;
}

function extractDeterministicSummary(
  role: Role,
  inputHistory: ModelTurnRequest['input'],
  workingDigest: string[],
  statusProjection: StatusProjection,
): ExtractedSummary {
  const serialized = inputHistory.map(serializeInputItem).filter(Boolean);
  const combined = [...workingDigest, ...serialized];
  const toolCalls = serialized.filter((l) => l.startsWith('CALL '));
  const toolResults = serialized.filter((l) => l.startsWith('RESULT['));

  const lastLines = combined.slice(-6);
  const lastCompletedRaw =
    toolCalls[toolCalls.length - 1] ??
    lastLines[lastLines.length - 1] ??
    `Completed latest ${role} turn`;
  const lastCompletedAction = redactSensitiveText(lastCompletedRaw).slice(0, 220);

  const completedWork = (toolCalls.length > 0 ? toolCalls.slice(-5) : combined.slice(-5)).map((line) =>
    redactSensitiveText(line).slice(0, 180),
  );

  const pendingNextSteps: string[] = [];
  for (const c of statusProjection.activeChecklists) {
    if (c.state !== 'DONE' && c.state !== 'ARCHIVED' && c.state !== 'CANCELLED') {
      pendingNextSteps.push(`Continue checklist ${c.id} (${c.state}): ${c.subject}`);
    }
  }
  if (pendingNextSteps.length === 0) {
    pendingNextSteps.push(`Resume ${role} role work from compacted handoff`);
  }

  const openRisksOrBlockers: string[] = [...statusProjection.activeBlockers];
  for (const res of toolResults) {
    if (res.includes('"error"') || res.includes('EXECUTION_MODE_RESTRICTED')) {
      openRisksOrBlockers.push(redactSensitiveText(res).slice(0, 160));
    }
  }

  const lessons: ExtractedSummary['lessons'] = [];
  if (lastCompletedAction) {
    lessons.push({
      kind: role === 'reviewer' || role === 'reporter' ? 'procedural' : 'episodic',
      content: `${role} last completed: ${lastCompletedAction}`,
      sourceRefs: [`ctx:${role}`],
      applicableWhen: [role, 'compact', 'continuation'],
    });
  }

  return {
    lastCompletedAction,
    completedWork: completedWork.slice(0, 6),
    pendingNextSteps: pendingNextSteps.slice(0, 6),
    openRisksOrBlockers: openRisksOrBlockers.slice(0, 5),
    lessons,
  };
}

async function summarizeWithProvider(params: {
  openAiApiKey?: string | null;
  anthropicApiKey?: string | null;
  xaiApiKey?: string | null;
  modelId: string;
  role: Role;
  digestText: string;
  signal: AbortSignal;
}): Promise<ExtractedSummary | null> {
  try {
    const provider = providerForModel(params.modelId, params);
    let outputText = '';
    for await (const ev of provider.runTurn(
      {
        model: params.modelId,
        instructions:
          'You are a concise session context compactor. Return ONLY valid JSON with keys: lastCompletedAction (string), completedWork (string[]), pendingNextSteps (string[]), openRisksOrBlockers (string[]), lessons (array of { kind: "procedural"|"domain"|"project"|"episodic", content: string, sourceRefs: string[], applicableWhen: string[] }). Do not include secrets. ' +
          'Store only reusable lessons. Describe a specific check, its reason and when it applies. Use concrete task terms in applicableWhen. Keep one-off permissions, assignments, status and verdicts in the handoff fields. Return an empty lessons array if nothing transfers.',
        input: [
          {
            role: 'user',
            content: `Summarize this ${params.role} session before context compaction, focusing on what was done last, what remains, blockers, and reusable lessons:\n\n${params.digestText}`,
          },
        ],
        toolChoiceNone: true,
        store: false,
      },
      params.signal,
    )) {
      if (params.signal.aborted) return null;
      if (ev.type === 'completed') {
        outputText = ev.outputText;
      } else if (ev.type === 'error') {
        return null;
      }
    }

    const parsed = JSON.parse(stripJsonFences(outputText)) as Partial<ExtractedSummary>;
    if (typeof parsed.lastCompletedAction !== 'string' || !parsed.lastCompletedAction.trim()) {
      return null;
    }
    const allowedKinds = new Set<MemoryEntry['kind']>(['procedural', 'domain', 'project', 'episodic', 'semantic']);
    const lessons = Array.isArray(parsed.lessons)
      ? parsed.lessons
          .filter((l) => l && typeof l.content === 'string' && l.content.trim().length > 0)
          .slice(0, 4)
          .map((l) => ({
            kind: allowedKinds.has(l.kind) ? l.kind : 'procedural',
            content: redactSensitiveText(l.content).slice(0, 260),
            sourceRefs: Array.isArray(l.sourceRefs) ? l.sourceRefs.map(String).slice(0, 5) : [`ctx:${params.role}`],
            applicableWhen: Array.isArray(l.applicableWhen)
              ? l.applicableWhen.map(String).slice(0, 6)
              : [params.role],
          }))
      : [];

    return {
      lastCompletedAction: redactSensitiveText(parsed.lastCompletedAction).slice(0, 240),
      completedWork: Array.isArray(parsed.completedWork)
        ? parsed.completedWork.map((x) => redactSensitiveText(String(x)).slice(0, 200)).slice(0, 6)
        : [],
      pendingNextSteps: Array.isArray(parsed.pendingNextSteps)
        ? parsed.pendingNextSteps.map((x) => redactSensitiveText(String(x)).slice(0, 200)).slice(0, 6)
        : [],
      openRisksOrBlockers: Array.isArray(parsed.openRisksOrBlockers)
        ? parsed.openRisksOrBlockers.map((x) => redactSensitiveText(String(x)).slice(0, 200)).slice(0, 5)
        : [],
      lessons,
    };
  } catch {
    return null;
  }
}

export async function compactSessionContext(
  params: CompactSessionParams,
): Promise<CompactSessionResult> {
  if (params.signal?.aborted) return { compacted: false, reason: 'ABORTED' };
  if (!isSafeCompactionBoundary(params.inputHistory)) {
    return { compacted: false, reason: 'UNSAFE_TOOL_CALL_BOUNDARY' };
  }

  const tokensBefore = Math.max(
    params.observedInputTokens,
    estimateInputTokens(params.instructions, params.tools, params.inputHistory),
  );

  const activeContext = params.role === 'executor' ? params.executorContext
    : params.role === 'coordinator' ? params.planningContext
    : params.role === 'reviewer' || params.role === 'reporter' ? params.reconciliationContext : undefined;
  const summaryHistory = activeContext
    ? scopedSummaryHistory(params.inputHistory, params.role !== 'executor') : params.inputHistory;
  const actions = activeContext ? params.observedActions?.slice(-12) ?? [] : [];
  const recentSerialized = summaryHistory.map(serializeInputItem).filter(Boolean);
  const tailHighlight = recentSerialized.slice(-6).join('\n');
  const fullDigest = redactSensitiveText(
    [
      ...(actions.length ? ['### Controller tool outcomes, oldest first', ...actions] : []),
      '### Working Digest',
      ...params.workingDigest.slice(-10),
      '### Recent Session Turns & Tool Calls',
      ...recentSerialized.slice(-16),
      '### Final Actions Before Compaction',
      tailHighlight,
    ].join('\n'),
  ).slice(0, 12_000);

  const deterministic = extractDeterministicSummary(
    params.role,
    summaryHistory,
    params.workingDigest,
    params.statusProjection,
  );
  let liveSummary: ExtractedSummary | null = null;
  if (params.openAiApiKey || params.anthropicApiKey || params.xaiApiKey) {
    const signal = params.signal ?? new AbortController().signal;
    // A provider may finish late even after receiving Stop. Only this caller can commit memory.
    let onStop!: () => void;
    const cancelled = new Promise<null>(resolve => { onStop = () => resolve(null); });
    signal.addEventListener('abort', onStop, { once: true });
    try {
      liveSummary = await Promise.race([cancelled, summarizeWithProvider({
        openAiApiKey: params.openAiApiKey,
        anthropicApiKey: params.anthropicApiKey,
        xaiApiKey: params.xaiApiKey,
        modelId: params.summarizerModelId ?? params.modelId,
        role: params.role,
        digestText: fullDigest,
        signal,
      })]);
    } finally {
      signal.removeEventListener('abort', onStop);
    }
  }
  // Cancellation is not a provider failure. It must not trigger deterministic lesson writes either.
  if (params.signal?.aborted) return { compacted: false, reason: 'ABORTED' };
  const extracted = liveSummary ?? deterministic;
  // A compactor may have seen no tool bodies. Never store its guess about the last
  // operation as an observed fact or repeat that guess in a later handoff.
  if (actions.length) {
    const advice = (text: string) => !params.conflictsWithEvidence?.(text);
    extracted.pendingNextSteps = extracted.pendingNextSteps.filter(advice);
    extracted.openRisksOrBlockers = extracted.openRisksOrBlockers.filter(advice);
    extracted.lessons = liveSummary ? extracted.lessons.filter(lesson => advice(lesson.content) &&
      lesson.content !== extracted.lastCompletedAction && !extracted.completedWork.includes(lesson.content)) : [];
    extracted.lastCompletedAction = actions.at(-1)!;
    extracted.completedWork = actions;
  }

  const logicalAgentId = `${params.role}-${params.projectId}`;
  const now = params.clock.now();
  const nextContextEpoch = params.currentContextEpoch + 1;
  const committedEntries: MemoryEntry[] = [];

  // A just-written summary is already in the handoff. Do not echo it back as
  // independent prior experience or let it displace a matching earlier lesson.
  const reflectionCue = [params.recallCue ?? extracted.lastCompletedAction, ...extracted.pendingNextSteps].join('\n');
  const recalledSignals = selectReminders(params.recallEngine, logicalAgentId, params.role, nextContextEpoch, reflectionCue);

  const lessonsToCommit =
    extracted.lessons.length > 0
      ? extracted.lessons
      : [
          {
            kind: (params.role === 'reviewer' || params.role === 'reporter'
              ? 'procedural'
              : 'episodic') as MemoryEntry['kind'],
            content: `${params.role} compacted at epoch ${nextContextEpoch}: ${extracted.lastCompletedAction}`,
            sourceRefs: [`session:${params.sessionId}`, `epoch:${nextContextEpoch}`],
            applicableWhen: [params.role, 'compact'],
          },
        ];

  for (let i = 0; i < lessonsToCommit.length; i++) {
    const lesson = lessonsToCommit[i]!;
    const entry: MemoryEntry = {
      id: `mem-${params.role}-${now}-${i + 1}`,
      kind: lesson.kind,
      content: redactSensitiveText(lesson.content).slice(0, 280),
      scope: { projectId: params.projectId, agentId: logicalAgentId },
      sourceRefs: [...new Set([`session:${params.sessionId}`, ...lesson.sourceRefs])],
      evidenceKind: liveSummary && extracted.lessons.length ? 'inferred' : 'observed',
      validity: 'active',
      confidence: 0.85,
      significance: 0.8,
      retentionClass: 'session-compaction',
      createdAt: now,
      applicableWhen: [...new Set([params.role, ...lesson.applicableWhen])],
      counterexamples: [],
      memoryRevision: 1,
      derivedFromRefs: [],
      falsificationConditions: [],
    };
    const baseHead = params.memoryStore.getHead(logicalAgentId);
    const patchRes = params.memoryStore.applyPatch({
      id: `cmp-patch-${params.sessionId}-${now}-${i + 1}`,
      agentId: logicalAgentId,
      baseHead,
      contextEpoch: nextContextEpoch,
      generationVector: {},
      observedThrough: `compact:${params.sessionId}:e${nextContextEpoch}`,
      operations: [{ op: 'ADD', targetIds: [entry.id], entry, sourceRefs: entry.sourceRefs }],
    });
    if (patchRes.committed) {
      committedEntries.push(entry);
    }
  }

  // Persist provenance only. The caller revalidates the selected sources at dispatch.
  const recalledMemoryIds = recalledSignals.flatMap(s => s.sourceMemoryRevisions.map(ref => ref.id));

  const handoffText = [
    `SESSION_COMPACTION_HANDOFF (epoch ${params.currentContextEpoch} -> ${nextContextEpoch}, reason=${params.triggerReason}):`,
    `- Last Completed Action: ${extracted.lastCompletedAction}`,
    `- Completed Work:\n${extracted.completedWork.map((w) => `  * ${w}`).join('\n') || '  * (none)'}`,
    `- Pending Next Steps:\n${extracted.pendingNextSteps.map((s) => `  * ${s}`).join('\n') || '  * (none)'}`,
    `- Open Risks / Blockers:\n${extracted.openRisksOrBlockers.map((r) => `  * ${r}`).join('\n') || '  * (none)'}`,
  ].join('\n');

  const rebuiltInput: ModelTurnRequest['input'] = activeContext ? [
    { role: 'user', content: 'ADVISORY progress summary only. Ignore stale assignments and paths.\n' + handoffText },
    ...activeContext,
  ] : [
    {
      role: 'developer',
      content: `READ_ONLY_STATUS_PROJECTION:\n${JSON.stringify(params.statusProjection)}`,
    },
    {
      role: 'developer',
      content: handoffText,
    },
    {
      role: 'user',
      content: `Continue from context epoch ${nextContextEpoch}. Last completed action was: "${extracted.lastCompletedAction}". Proceed with the pending next steps.`,
    },
  ];

  if (params.projectConventions && !activeContext) {
    rebuiltInput.unshift({ role: 'user', content: params.projectConventions });
  }
  if (params.role === 'reviewer' && params.reviewToolEvidence) {
    rebuiltInput.push({ role: 'user', content: params.reviewToolEvidence });
  }
  const tokensAfter = estimateInputTokens(params.instructions, params.tools, rebuiltInput);

  return {
    compacted: true,
    summary: {
      compactedAt: now,
      fromContextEpoch: params.currentContextEpoch,
      toContextEpoch: nextContextEpoch,
      tokensBefore,
      tokensAfter,
      triggerReason: params.triggerReason,
      lastCompletedAction: extracted.lastCompletedAction,
      completedWork: extracted.completedWork,
      pendingNextSteps: extracted.pendingNextSteps,
      openRisksOrBlockers: extracted.openRisksOrBlockers,
      lessonsCommitted: committedEntries.length,
      recalledMemoryIds,
      recalledMemoryHighlights: [],
    },
    rebuiltInput,
    nextContextEpoch,
    committedEntries,
    recalledSignals,
  };
}
