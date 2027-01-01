import OpenAI from 'openai';
import type { RiskTier, Role } from '@agent-idea/contracts';

export type ModelModality = 'text' | 'image' | 'file';

export interface CatalogModelEntry {
  id: string;
  ownedBy: string;
  tierHint: 'fast' | 'balanced' | 'reasoning';
  modalities: ModelModality[];
  source: 'openai-api' | 'deterministic-fallback';
}

export interface ModelSelectionDecision {
  modelId: string;
  source: 'explicit-override' | 'coordinator-auto';
  rationale: string;
}

const FALLBACK_MODELS: CatalogModelEntry[] = [
  {
    id: 'gpt-4.1-mini',
    ownedBy: 'openai',
    tierHint: 'fast',
    modalities: ['text', 'image', 'file'],
    source: 'deterministic-fallback',
  },
  {
    id: 'gpt-4.1',
    ownedBy: 'openai',
    tierHint: 'balanced',
    modalities: ['text', 'image', 'file'],
    source: 'deterministic-fallback',
  },
  {
    id: 'o4-mini',
    ownedBy: 'openai',
    tierHint: 'reasoning',
    modalities: ['text', 'image', 'file'],
    source: 'deterministic-fallback',
  },
];

export function classifyModelModalities(_modelId: string): ModelModality[] {
  return ['text', 'image', 'file'];
}

export function classifyModelTier(modelId: string): CatalogModelEntry['tierHint'] {
  const lower = modelId.toLowerCase();
  if (lower.startsWith('o1') || lower.startsWith('o3') || lower.startsWith('o4') || lower.includes('pro')) {
    return 'reasoning';
  }
  if (lower.includes('mini') || lower.includes('nano') || lower.includes('flash')) {
    return 'fast';
  }
  return 'balanced';
}

export async function fetchOpenAIModelCatalog(
  apiKey: string | null,
  baseURL?: string,
): Promise<{ models: CatalogModelEntry[]; fromLiveApi: boolean; error?: string }> {
  if (!apiKey) {
    return { models: [...FALLBACK_MODELS], fromLiveApi: false };
  }

  try {
    const client = new OpenAI({ apiKey, baseURL });
    const entries: CatalogModelEntry[] = [];
    for await (const m of client.models.list()) {
      entries.push({
        id: m.id,
        ownedBy: m.owned_by ?? 'openai',
        tierHint: classifyModelTier(m.id),
        modalities: classifyModelModalities(m.id),
        source: 'openai-api',
      });
    }
    entries.sort((a, b) => a.id.localeCompare(b.id));

    return {
      models: entries.length > 0 ? entries : [...FALLBACK_MODELS],
      fromLiveApi: entries.length > 0,
    };
  } catch (err) {
    const anyErr = err as { status?: number; message?: string };
    return {
      models: [...FALLBACK_MODELS],
      fromLiveApi: false,
      error: anyErr.status ? `HTTP_${anyErr.status}` : (anyErr.message ?? 'CATALOG_FETCH_ERROR'),
    };
  }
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
  const pool = input.requiresMultimodal
    ? rawPool.filter((m) => m.modalities.includes('image') || m.modalities.includes('file'))
    : rawPool;
  const effectivePool = pool.length > 0 ? pool : rawPool;

  if (input.explicitOverride && effectivePool.some((m) => m.id === input.explicitOverride)) {
    return {
      modelId: input.explicitOverride,
      source: 'explicit-override',
      rationale: `Using explicit override ${input.explicitOverride} for ${input.role}`,
    };
  }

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

  const exactTierMatch = effectivePool.find((m) => m.tierHint === desiredTier);
  if (exactTierMatch) {
    return {
      modelId: exactTierMatch.id,
      source: 'coordinator-auto',
      rationale: `Coordinator selected ${exactTierMatch.id} (${desiredTier}${input.requiresMultimodal ? ', multimodal' : ''}) for role=${input.role}, tier=${input.riskTier ?? 'STANDARD'}`,
    };
  }

  const balancedFallback = effectivePool.find((m) => m.tierHint === 'balanced') ?? effectivePool[0]!;
  return {
    modelId: balancedFallback.id,
    source: 'coordinator-auto',
    rationale: `Coordinator selected fallback ${balancedFallback.id} for role=${input.role}`,
  };
}
