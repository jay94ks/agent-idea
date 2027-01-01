import type { Role } from '@agent-idea/contracts';
import type { CatalogModelEntry } from './model-catalog.js';
import { xaiClient, xaiHttpStatus } from './xai-client.js';

export const GROK_ROLE_MODELS: Record<Role, string> = {
  conversation: 'grok-4.3', coordinator: 'grok-4.7', executor: 'grok-4.7',
  reviewer: 'grok-4.7', reporter: 'grok-4.3',
};

// Only conventional single-model chat IDs. The registry also lists media, voice,
// embedding, multi-agent, experimental and account-restricted beta endpoints.
export function isGrokChat(id: string): boolean {
  return id.length <= 110 && /^grok-(?:\d+(?:[.-]\d+)*|code-fast-\d+)(?:-(?:latest|fast|mini|reasoning|non-reasoning|\d+))*$/.test(id);
}

export function grokLimits(id: string) {
  const contextWindowTokens = /^grok-4\.3(?:-|$)/.test(id) ? 1_000_000 :
    /^grok-4\.[567](?:-|$)/.test(id) ? 500_000 : 128_000;
  return { contextWindowTokens, maxOutputTokens: contextWindowTokens === 128_000 ? 16_384 : 128_000 };
}

type ModelInfo = {
  id: string;
  context_length?: number;
  max_output_tokens?: number;
  input_modalities?: string[];
  output_modalities?: string[];
};

export function grokEntry(model: ModelInfo, live: boolean): CatalogModelEntry {
  const { id } = model;
  const economical = /^grok-4\.3(?:-|$)/.test(id) || /-(?:fast|mini)(?:-|$)/.test(id);
  const limits = grokLimits(id);
  const safe = (n: number | undefined, fallback: number) => n && Number.isSafeInteger(n) && n > 0 ? n : fallback;
  const contextWindowTokens = safe(model.context_length, limits.contextWindowTokens);
  const image = model.input_modalities?.includes('image') ?? /^grok-4\.[3567](?:-|$)/.test(id);
  return {
    id, ownedBy:'xai', provider:'xai', modalities:image ? ['text','image'] : ['text'],
    contextWindowTokens,
    maxOutputTokens:Math.min(contextWindowTokens, safe(model.max_output_tokens, limits.maxOutputTokens)),
    tierHint:economical ? 'fast' : 'reasoning', costTier:economical ? 'low' : 'medium',
    latencyTier:economical ? 'fast' : 'moderate',
    recommendedFor:economical ? ['conversation','reporter'] : ['coordinator','executor','reviewer'],
    strengths:[economical ? 'Lower-cost intake and summaries' : 'Reasoning, coding and evidence-based review'],
    tradeoffs:[economical ? 'Use a stronger model for difficult reviews' : 'Large prompts can trigger long-context rates'],
    source:live ? 'xai-api' : 'deterministic-fallback',
  };
}

export const XAI_FALLBACK_MODELS = ['grok-4.7','grok-4.6','grok-4.5','grok-4.3'].map(id => grokEntry({id},false));

export async function fetchXaiModelCatalog(apiKey: string | null) {
  const fallback = (error?:string) => ({models:structuredClone(XAI_FALLBACK_MODELS),fromLiveApi:false,error});
  if (!apiKey) return fallback();
  if (!/^xai-\S+$/i.test(apiKey)) return fallback('INVALID_XAI_KEY');
  try {
    const models = new Map<string,CatalogModelEntry>();
    for await (const row of xaiClient(apiKey,15_000).models.list()) {
      const model: ModelInfo = row;
      if (typeof model.id !== 'string' || !isGrokChat(model.id)) continue;
      if (model.output_modalities && !model.output_modalities.includes('text')) continue;
      if (model.input_modalities && !model.input_modalities.includes('text')) continue;
      models.set(model.id,grokEntry(model,true));
    }
    return models.size ? { models:[...models.values()],fromLiveApi:true,error:undefined } : fallback('NO_MODELS');
  } catch (err) {
    const status = xaiHttpStatus(err);
    return fallback(status ? 'HTTP_' + status : 'CATALOG_FETCH_ERROR');
  }
}
