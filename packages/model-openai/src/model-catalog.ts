import OpenAI from 'openai';
import { CLAUDE_ROLE_MODELS, claudeLimits } from './anthropic-catalog.js';
import { modelProviderId } from './provider.js';
import { GROK_ROLE_MODELS, grokEntry, grokLimits, isGrokChat } from './xai-catalog.js';
import type { RiskTier, Role } from '@agent-idea/contracts';

export type ModelModality = 'text' | 'image' | 'file';

export interface CatalogModelEntry {
  id: string;
  ownedBy: string;
  tierHint: 'fast' | 'balanced' | 'reasoning';
  modalities: ModelModality[];
  contextWindowTokens: number;
  maxOutputTokens: number;
  costTier: 'low' | 'medium' | 'high';
  latencyTier: 'fast' | 'moderate' | 'slow';
  recommendedFor: Role[];
  strengths: string[];
  tradeoffs: string[];
  provider?: 'openai' | 'anthropic' | 'xai';
  source: 'openai-api' | 'anthropic-api' | 'xai-api' | 'deterministic-fallback';
}

export interface ModelSelectionDecision {
  modelId: string;
  source: 'explicit-override' | 'coordinator-auto';
  rationale: string;
}

export const DEFAULT_MODEL_ID = 'gpt-6.2-sol';

export const DEFAULT_ROLE_MODELS: Record<Role, string> = {
  conversation: 'gpt-6-luna',
  coordinator: 'gpt-6.3-astra',
  executor: 'gpt-6.2-sol',
  reviewer: 'gpt-6.3-astra',
  reporter: 'gpt-6-luna',
};

export function getModelProfile(
  modelId: string,
): Pick<CatalogModelEntry, 'costTier' | 'latencyTier' | 'recommendedFor' | 'strengths' | 'tradeoffs'> {
  const lower = modelId.toLowerCase();
  if (modelProviderId(lower) === 'xai') {
    const {costTier, latencyTier, recommendedFor, strengths, tradeoffs} = grokEntry({id:lower},false);
    return {costTier, latencyTier, recommendedFor, strengths, tradeoffs};
  }
  if (lower.includes('astra')) {
    return {
      costTier: 'high',
      latencyTier: 'slow',
      recommendedFor: ['coordinator', 'reviewer'],
      strengths: [
        'Top-tier multi-step reasoning, DAG decomposition, and architecture planning',
        'Highest code review accuracy and subtle defect detection',
        '1.05M context window with native multimodal and agentic tool use',
      ],
      tradeoffs: [
        'Highest token cost per turn',
        'Slower latency than Sol or Luna for routine interactive tasks',
      ],
    };
  }
  if (lower.includes('sol')) {
    return {
      costTier: 'medium',
      latencyTier: 'moderate',
      recommendedFor: ['executor', 'coordinator'],
      strengths: [
        'Strong coding, refactoring, and multi-round tool execution balance',
        '1.05M context window with reliable structured outputs',
        'Lower cost and faster throughput than Astra',
      ],
      tradeoffs: [
        'Slightly less deep on adversarial edge-case reasoning than Astra',
        'Higher cost than Luna for lightweight intake or summaries',
      ],
    };
  }
  if (lower.includes('terra')) {
    return {
      costTier: 'medium',
      latencyTier: 'fast',
      recommendedFor: ['executor', 'conversation'],
      strengths: [
        'Optimized for visual/UI reasoning, multimodal layout inspection, and fast drafting',
        '1.05M context window with strong UI and computer-use precision',
      ],
      tradeoffs: [
        'Less specialized for heavy backend/systems architecture than Astra/Sol',
      ],
    };
  }
  if (lower.includes('luna')) {
    return {
      costTier: 'low',
      latencyTier: 'fast',
      recommendedFor: ['conversation', 'reporter'],
      strengths: [
        'Lowest cost and fastest response latency in the GPT-6 family',
        '1.05M context window; ideal for front-desk intake, routing, compaction summaries, and report synthesis',
      ],
      tradeoffs: [
        'Lower complex multi-file coding and deep adversarial review accuracy than Sol/Astra',
      ],
    };
  }
  if (
    lower.startsWith('o1') ||
    lower.startsWith('o3') ||
    lower.startsWith('o4') ||
    lower.includes('pro') ||
    lower.includes('thinking')
  ) {
    return {
      costTier: 'high',
      latencyTier: 'slow',
      recommendedFor: ['reviewer', 'coordinator'],
      strengths: [
        'Specialized reasoning focus for complex logic and verification checks',
      ],
      tradeoffs: [
        'Higher latency and cost per turn than fast/balanced models',
        lower.startsWith('gpt-6') ? 'Slower throughput for routine tool loops' : 'Older generation compared to GPT-6 Astra',
      ],
    };
  }
  if (lower.includes('mini') || lower.includes('nano') || lower.includes('flash') || lower.includes('lite')) {
    return {
      costTier: 'low',
      latencyTier: 'fast',
      recommendedFor: ['conversation', 'reporter'],
      strengths: [
        'Low token cost and fast response time for simple routing or summaries',
      ],
      tradeoffs: [
        'Reduced depth on complex multi-file coding and review tasks',
        lower.startsWith('gpt-6') ? 'Less capable than Sol/Astra for architecture decisions' : 'Older generation compared to GPT-6 Luna',
      ],
    };
  }
  return {
    costTier: 'medium',
    latencyTier: 'moderate',
    recommendedFor: ['executor'],
    strengths: [
      'General-purpose conversational and code generation capabilities',
    ],
    tradeoffs: [
      lower.startsWith('gpt-6') ? 'Balanced profile without specialized Astra reasoning depth' : 'Older generation compared to GPT-6 Sol/Astra',
    ],
  };
}

export const FALLBACK_MODELS: CatalogModelEntry[] = [
  {
    id: 'gpt-6.3-astra',
    ownedBy: 'openai',
    tierHint: 'reasoning',
    modalities: ['text', 'image', 'file'],
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    ...getModelProfile('gpt-6.3-astra'),
    source: 'deterministic-fallback',
  },
  {
    id: 'gpt-6.2-sol',
    ownedBy: 'openai',
    tierHint: 'balanced',
    modalities: ['text', 'image', 'file'],
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    ...getModelProfile('gpt-6.2-sol'),
    source: 'deterministic-fallback',
  },
  {
    id: 'gpt-6.1-terra',
    ownedBy: 'openai',
    tierHint: 'balanced',
    modalities: ['text', 'image', 'file'],
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    ...getModelProfile('gpt-6.1-terra'),
    source: 'deterministic-fallback',
  },
  {
    id: 'gpt-6-luna',
    ownedBy: 'openai',
    tierHint: 'fast',
    modalities: ['text', 'image', 'file'],
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    ...getModelProfile('gpt-6-luna'),
    source: 'deterministic-fallback',
  },
];

export function getModelContextLimits(modelId: string): {
  contextWindowTokens: number;
  maxOutputTokens: number;
} {
  const lower = modelId.toLowerCase();
  if (modelProviderId(lower) === 'anthropic') return claudeLimits(lower);
  if (modelProviderId(lower) === 'xai') return grokLimits(lower);
  if (lower.startsWith('gpt-6')) {
    return { contextWindowTokens: 1_050_000, maxOutputTokens: 128_000 };
  }
  if (lower.startsWith('gpt-5.6') || lower.startsWith('gpt-5.5')) {
    return { contextWindowTokens: 1_050_000, maxOutputTokens: 128_000 };
  }
  if (lower.startsWith('gpt-5')) {
    return { contextWindowTokens: 400_000, maxOutputTokens: 128_000 };
  }
  if (lower.startsWith('gpt-4.1')) {
    return { contextWindowTokens: 1_000_000, maxOutputTokens: 32_768 };
  }
  if (lower.startsWith('o3') || lower.startsWith('o4')) {
    return { contextWindowTokens: 200_000, maxOutputTokens: 100_000 };
  }
  return { contextWindowTokens: 128_000, maxOutputTokens: 16_384 };
}

export function classifyModelModalities(modelId: string): ModelModality[] {
  if (modelProviderId(modelId) === 'xai') return grokEntry({id:modelId.toLowerCase()},false).modalities;
  return ['text', 'image', 'file'];
}

export function classifyModelTier(modelId: string): CatalogModelEntry['tierHint'] {
  const lower = modelId.toLowerCase();
  if (modelProviderId(lower) === 'xai') return grokEntry({id:lower},false).tierHint;
  if (
    lower.includes('astra') ||
    lower.includes('pro') ||
    lower.startsWith('o1') ||
    lower.startsWith('o3') ||
    lower.startsWith('o4') ||
    lower.includes('thinking') ||
    lower.includes('deep-research')
  ) {
    return 'reasoning';
  }
  if (
    lower.includes('luna') ||
    lower.includes('mini') ||
    lower.includes('nano') ||
    lower.includes('flash') ||
    lower.includes('lite')
  ) {
    return 'fast';
  }
  return 'balanced';
}

function isAutoSelectableChatModel(id: string): boolean {
  const lower = id.toLowerCase();
  if (modelProviderId(lower) === 'xai') return isGrokChat(id);
  const excludedTokens = [
    'embedding',
    'whisper',
    'tts',
    'dall-e',
    'gpt-image',
    'moderation',
    'babbage',
    'davinci',
    'realtime',
    'audio',
    'transcribe',
    'sora',
  ];
  return !excludedTokens.some((tok) => lower.includes(tok));
}

function scoreModelCandidate(id: string, desiredTier: CatalogModelEntry['tierHint']): number {
  const lower = id.toLowerCase();
  if (modelProviderId(lower) === 'xai') {
    const version = lower.match(/^grok-(\d)(?:[.-](\d))?/);
    return Number(version?.[1] ?? 0) * 10 + Number(version?.[2] ?? 0) - (lower.includes('-latest') ? 1 : 0);
  }
  if (modelProviderId(lower) === 'anthropic') {
    const version = lower.match(/-(\d+)(?:-(\d{1,2})(?:-|$))?/);
    const rank = Number(version?.[1] ?? 0) * 10 + Number(version?.[2] ?? 0);
    return rank + (lower.startsWith('claude-opus-') ? 30 : 0);
  }
  let score = 0;

  const gptMatch = lower.match(/^gpt-(\d+)(?:\.(\d+))?/);
  if (gptMatch) {
    const major = Number(gptMatch[1] ?? 0);
    const minor = Number(gptMatch[2] ?? 0);
    score += major * 100 + minor * 10;
  }

  if (desiredTier === 'reasoning') {
    if (lower.includes('astra')) score += 80;
    else if (lower.includes('pro')) score += 50;
    if (lower.startsWith('o4')) score += 380;
    else if (lower.startsWith('o3')) score += 360;
    else if (lower.startsWith('o1')) score += 340;
  } else if (desiredTier === 'balanced') {
    if (lower.includes('sol')) score += 80;
    else if (lower.includes('terra')) score += 60;
  } else if (desiredTier === 'fast') {
    if (lower.includes('luna')) score += 80;
    else if (lower.includes('terra')) score += 50;
    else if (lower.includes('mini')) score += 40;
    else if (lower.includes('nano')) score += 30;
  }

  if (/-\d{4}-\d{2}-\d{2}$/.test(lower)) {
    score -= 5;
  }
  if (lower === 'chat-latest') {
    score -= 200;
  }

  return score;
}

export async function fetchOpenAIModelCatalog(
  apiKey: string | null,
  baseURL?: string,
): Promise<{ models: CatalogModelEntry[]; fromLiveApi: boolean; error?: string }> {
  if (apiKey && /^(?:xai-|sk-ant-)/i.test(apiKey.trim())) {
    return { models: structuredClone(FALLBACK_MODELS), fromLiveApi:false, error:'INVALID_OPENAI_KEY' };
  }
  if (!apiKey) {
    return { models: FALLBACK_MODELS.map((m) => ({ ...m })), fromLiveApi: false };
  }

  try {
    const client = new OpenAI({ apiKey, baseURL });
    const entries: CatalogModelEntry[] = [];
    for await (const m of client.models.list()) {
      if (modelProviderId(m.id) !== 'openai') continue;
      const limits = getModelContextLimits(m.id);
      entries.push({
        id: m.id,
        ownedBy: m.owned_by ?? 'openai',
        tierHint: classifyModelTier(m.id),
        modalities: classifyModelModalities(m.id),
        contextWindowTokens: limits.contextWindowTokens,
        maxOutputTokens: limits.maxOutputTokens,
        ...getModelProfile(m.id),
        source: 'openai-api',
      });
    }
    entries.sort((a, b) => a.id.localeCompare(b.id));

    return {
      models: entries.length > 0 ? entries : FALLBACK_MODELS.map((m) => ({ ...m })),
      fromLiveApi: entries.length > 0,
    };
  } catch (err) {
    const anyErr = err as { status?: number; message?: string };
    return {
      models: FALLBACK_MODELS.map((m) => ({ ...m })),
      fromLiveApi: false,
      error: anyErr.status ? `HTTP_${anyErr.status}` : 'CATALOG_FETCH_ERROR',
    };
  }
}

export function getDefaultModelForRole(
  role: Role,
  catalog: CatalogModelEntry[],
): ModelSelectionDecision {
  const rawPool = catalog.length > 0 ? catalog : FALLBACK_MODELS;
  const preferredId = DEFAULT_ROLE_MODELS[role];
  const found = rawPool.find((m) => m.id === preferredId);
  if (found) {
    return {
      modelId: found.id,
      source: 'coordinator-auto',
      rationale: `Role default ${found.id} (${found.costTier} cost, ${found.latencyTier} latency) — ${found.strengths[0] ?? 'recommended default'}`,
    };
  }
  const riskTier: RiskTier =
    role === 'reviewer' || role === 'coordinator'
      ? 'HIGH_ASSURANCE'
      : role === 'conversation' || role === 'reporter'
        ? 'LOW'
        : 'STANDARD';
  return selectModelFromCatalog(rawPool, { role, riskTier });
}

export function formatModelCatalogForCoordinator(
  catalog: CatalogModelEntry[],
  maxItems = 10,
): Array<{
  id: string;
  tierHint: CatalogModelEntry['tierHint'];
  contextWindowTokens: number;
  costTier: CatalogModelEntry['costTier'];
  latencyTier: CatalogModelEntry['latencyTier'];
  recommendedFor: Role[];
  strengths: string[];
  tradeoffs: string[];
}> {
  const pool = (catalog.length > 0 ? catalog : FALLBACK_MODELS).filter((m) =>
    isAutoSelectableChatModel(m.id),
  );
  const effectivePool = pool.length > 0 ? pool : FALLBACK_MODELS;
  const defaultIds = new Set([...Object.values(DEFAULT_ROLE_MODELS), ...Object.values(CLAUDE_ROLE_MODELS), ...Object.values(GROK_ROLE_MODELS)]);

  const picked = new Map<string, CatalogModelEntry>();
  for (const m of effectivePool) {
    if (defaultIds.has(m.id)) picked.set(m.id, m);
  }

  for (const tier of ['reasoning', 'balanced', 'fast'] as const) {
    const ranked = effectivePool
      .filter((m) => m.tierHint === tier && !picked.has(m.id))
      .sort(
        (a, b) =>
          scoreModelCandidate(b.id, tier) - scoreModelCandidate(a.id, tier) ||
          a.id.localeCompare(b.id),
      );
    for (const m of ranked.slice(0, 2)) {
      if (picked.size >= maxItems) break;
      picked.set(m.id, m);
    }
  }

  return [...picked.values()].slice(0, maxItems).map((m) => ({
    id: m.id,
    tierHint: m.tierHint,
    contextWindowTokens: m.contextWindowTokens,
    costTier: m.costTier,
    latencyTier: m.latencyTier,
    recommendedFor: m.recommendedFor,
    strengths: m.strengths,
    tradeoffs: m.tradeoffs,
  }));
}

/**
 * Coordinator automatically selects an appropriate model from the live catalog
 * based on role, risk tier, and specialization unless an explicit session/role override is set.
 */
export function selectModelFromCatalog(
  catalog: CatalogModelEntry[],
  input: {
    role: Role;
    riskTier?: RiskTier;
    specialization?: string;
    requiresMultimodal?: boolean;
    explicitOverride?: string;
  },
): ModelSelectionDecision {
  const rawPool = catalog.length > 0 ? catalog : FALLBACK_MODELS;

  if (input.explicitOverride && modelProviderId(input.explicitOverride) === 'xai' &&
      (!isGrokChat(input.explicitOverride) || !rawPool.some(m => m.id === input.explicitOverride))) {
    throw new Error('XAI_MODEL_NOT_AVAILABLE');
  }
  if (input.explicitOverride && rawPool.some((m) => m.id === input.explicitOverride)) {
    return {
      modelId: input.explicitOverride,
      source: 'explicit-override',
      rationale: `Using explicit override ${input.explicitOverride} for ${input.role}`,
    };
  }

  const chatPool = rawPool.filter((m) => isAutoSelectableChatModel(m.id));
  if (!chatPool.length && rawPool.some(m => modelProviderId(m.id) === 'xai')) throw new Error('NO_CHAT_MODELS');
  const autoBase = chatPool.length > 0 ? chatPool : rawPool;
  const pool = input.requiresMultimodal
    ? autoBase.filter((m) => m.modalities.includes('image') || m.modalities.includes('file'))
    : autoBase;
  const effectivePool = pool.length > 0 ? pool : autoBase;

  let desiredTier: CatalogModelEntry['tierHint'] = 'balanced';
  if (
    input.riskTier === 'HIGH_ASSURANCE' ||
    input.role === 'reviewer' ||
    input.role === 'coordinator'
  ) {
    desiredTier = 'reasoning';
  } else if (
    input.riskTier === 'LOW' ||
    input.role === 'conversation' ||
    input.role === 'reporter'
  ) {
    desiredTier = 'fast';
  }

  const tierMatches = effectivePool
    .filter((m) => m.tierHint === desiredTier)
    .sort(
      (a, b) =>
        scoreModelCandidate(b.id, desiredTier) - scoreModelCandidate(a.id, desiredTier) ||
        a.id.localeCompare(b.id),
    );
  if (tierMatches.length > 0) {
    const chosen = tierMatches[0]!;
    return {
      modelId: chosen.id,
      source: 'coordinator-auto',
      rationale: `Coordinator selected ${chosen.id} (${desiredTier}${input.requiresMultimodal ? ', multimodal' : ''}, ${Math.round(chosen.contextWindowTokens / 1000)}k ctx, ${chosen.costTier} cost) for role=${input.role}, tier=${input.riskTier ?? 'STANDARD'}`,
    };
  }

  const rankedFallback = [...effectivePool].sort(
    (a, b) =>
      scoreModelCandidate(b.id, desiredTier) - scoreModelCandidate(a.id, desiredTier) ||
      a.id.localeCompare(b.id),
  );
  const chosen = rankedFallback[0]!;
  return {
    modelId: chosen.id,
    source: 'coordinator-auto',
    rationale: `Coordinator selected fallback ${chosen.id} (${Math.round(chosen.contextWindowTokens / 1000)}k ctx) for role=${input.role}`,
  };
}
