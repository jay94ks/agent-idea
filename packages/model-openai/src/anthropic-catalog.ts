import Anthropic from '@anthropic-ai/sdk';
import type { CatalogModelEntry } from './model-catalog.js';
import type { Role } from '@agent-idea/contracts';

// Claude API IDs, not Bedrock or Vertex IDs. See docs/DECISIONS.md D-4.20.
// Limited-access models enter the picker only if listed for this account.
const active = [
  'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2',
  'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6',
  'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001',
  'claude-fable-5-1', 'claude-fable-5',
];

export const CLAUDE_ROLE_MODELS: Record<Role, string> = {
  conversation: 'claude-haiku-5-5', coordinator: 'claude-opus-5-6', executor: 'claude-sonnet-5-6',
  reviewer: 'claude-opus-5-6', reporter: 'claude-haiku-5-5',
};

export function claudeLimits(id: string) {
  if (/^claude-(?:haiku|opus|sonnet)-4-5(?:-|$)/.test(id)) {
    return { contextWindowTokens: 200_000, maxOutputTokens: 64_000 };
  }
  return { contextWindowTokens: 1_000_000, maxOutputTokens: 128_000 };
}

type ModelInfo = {
  id: string;
  lifecycle?: string;
  max_input_tokens?: number | null;
  max_tokens?: number | null;
  capabilities?: { image_input?: { supported: boolean }; pdf_input?: { supported: boolean } } | null;
};

function claudeEntry(model: ModelInfo, live: boolean): CatalogModelEntry {
  const { id, capabilities } = model;
  const fast = id.startsWith('claude-haiku-');
  const reasoning = /^claude-(opus|fable|mythos)-/.test(id);
  const limits = claudeLimits(id);
  const safeLimit = (v: number | null | undefined, fallback: number) =>
    v && Number.isSafeInteger(v) && v > 0 ? v : fallback;
  const modalities: CatalogModelEntry['modalities'] = ['text'];
  if (capabilities?.image_input?.supported !== false) modalities.push('image');
  if (capabilities?.pdf_input?.supported !== false) modalities.push('file');
  return {
    id, provider: 'anthropic', ownedBy: 'anthropic', modalities,
    contextWindowTokens: safeLimit(model.max_input_tokens, limits.contextWindowTokens),
    maxOutputTokens: safeLimit(model.max_tokens, limits.maxOutputTokens),
    tierHint: fast ? 'fast' : reasoning ? 'reasoning' : 'balanced',
    costTier: fast ? 'low' : reasoning ? 'high' : 'medium',
    latencyTier: reasoning ? 'moderate' : 'fast',
    recommendedFor: fast ? ['conversation', 'reporter'] : reasoning ? ['coordinator', 'reviewer'] : ['executor'],
    strengths: [fast ? 'High-volume intake, classification and summaries' :
      reasoning ? 'Long-running reasoning, planning and code review' : 'Interactive coding and tool use'],
    tradeoffs: [fast ? 'Consider deeper review for complex changes' :
      reasoning ? 'Higher token cost for routine tasks' : 'Reserve difficult reviews for a reasoning model'],
    source: live ? 'anthropic-api' : 'deterministic-fallback',
  };
}

export const ANTHROPIC_FALLBACK_MODELS = active.map(id => claudeEntry({ id }, false));

export async function fetchAnthropicModelCatalog(apiKey: string | null, baseURL?: string) {
  const fallback = (error?: string) => ({ models: structuredClone(ANTHROPIC_FALLBACK_MODELS), fromLiveApi: false, error });
  if (!apiKey) return fallback();
  if (/^xai-/i.test(apiKey.trim())) return fallback('INVALID_ANTHROPIC_KEY');
  try {
    const client = new Anthropic({ apiKey, baseURL: baseURL ?? 'https://api.anthropic.com',
      authToken: null, maxRetries: 0, timeout: 15_000 });
    const models = new Map<string, CatalogModelEntry>();
    for await (const item of client.models.list({ limit: 100 })) {
      const model: ModelInfo = item;
      if (model.lifecycle && model.lifecycle !== 'active') continue;
      if (/^claude-[a-z0-9-]{1,110}$/.test(model.id)) models.set(model.id, claudeEntry(model, true));
    }
    return models.size ? { models: [...models.values()], fromLiveApi: true, error: undefined } : fallback('NO_MODELS');
  } catch (err) {
    return fallback(err instanceof Anthropic.APIError && err.status ? 'HTTP_' + err.status : 'CATALOG_FETCH_ERROR');
  }
}
