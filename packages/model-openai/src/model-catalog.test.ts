import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL_ID,
  DEFAULT_ROLE_MODELS,
  FALLBACK_MODELS,
  fetchOpenAIModelCatalog,
  formatModelCatalogForCoordinator,
  getDefaultModelForRole,
  getModelContextLimits,
  getModelProfile,
  selectModelFromCatalog,
} from './model-catalog.js';

describe('OpenAI Model Catalog & Coordinator Auto-Selection', () => {
  let baseURL = '';
  let server: ReturnType<typeof createServer>;

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'GET' && req.url?.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'chat-latest', owned_by: 'openai' },
              { id: 'gpt-4.1', owned_by: 'openai' },
              { id: 'gpt-4.1-mini', owned_by: 'openai' },
              { id: 'gpt-5.2-pro', owned_by: 'openai' },
              { id: 'gpt-6.3-astra', owned_by: 'openai' },
              { id: 'gpt-6.2-sol', owned_by: 'openai' },
              { id: 'gpt-6.2-sol-2026-10-15', owned_by: 'openai' },
              { id: 'gpt-6-luna', owned_by: 'openai' },
              { id: 'o4-mini', owned_by: 'openai' },
              { id: 'text-embedding-3-small', owned_by: 'openai' },
              { id: 'whisper-1', owned_by: 'openai' },
            ],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseURL = `http://127.0.0.1:${addr.port}/v1`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('uses latest GPT-6 family as fallback catalog with 1.05M context limits', () => {
    expect(DEFAULT_MODEL_ID).toBe('gpt-6.2-sol');
    expect(FALLBACK_MODELS.map((m) => m.id)).toEqual([
      'gpt-6.3-astra',
      'gpt-6.2-sol',
      'gpt-6.1-terra',
      'gpt-6-luna',
    ]);
    for (const m of FALLBACK_MODELS) {
      expect(m.contextWindowTokens).toBe(1_050_000);
      expect(m.maxOutputTokens).toBe(128_000);
    }
    expect(getModelContextLimits('gpt-5.2-pro')).toEqual({
      contextWindowTokens: 400_000,
      maxOutputTokens: 128_000,
    });
  });

  it('fetches all models returned by /v1/models without restricting or filtering IDs', async () => {
    const res = await fetchOpenAIModelCatalog('sk-test', baseURL);
    expect(res.fromLiveApi).toBe(true);
    const ids = res.models.map((m) => m.id);
    expect(ids).toEqual([
      'chat-latest',
      'gpt-4.1',
      'gpt-4.1-mini',
      'gpt-5.2-pro',
      'gpt-6-luna',
      'gpt-6.2-sol',
      'gpt-6.2-sol-2026-10-15',
      'gpt-6.3-astra',
      'o4-mini',
      'text-embedding-3-small',
      'whisper-1',
    ]);
  });

  it('Coordinator selects latest GPT-6 tier models over legacy/alias/utility models and respects explicit overrides', async () => {
    const { models } = await fetchOpenAIModelCatalog('sk-test', baseURL);

    // HIGH_ASSURANCE reviewer & coordinator -> gpt-6.3-astra
    const rev = selectModelFromCatalog(models, { role: 'reviewer', riskTier: 'HIGH_ASSURANCE' });
    expect(rev.modelId).toBe('gpt-6.3-astra');
    expect(rev.source).toBe('coordinator-auto');

    const coord = selectModelFromCatalog(models, { role: 'coordinator', riskTier: 'HIGH_ASSURANCE' });
    expect(coord.modelId).toBe('gpt-6.3-astra');

    // STANDARD executor -> canonical gpt-6.2-sol (not dated snapshot, not chat-latest)
    const exec = selectModelFromCatalog(models, { role: 'executor', riskTier: 'STANDARD' });
    expect(exec.modelId).toBe('gpt-6.2-sol');
    expect(exec.source).toBe('coordinator-auto');

    // LOW conversation & reporter -> gpt-6-luna
    const conv = selectModelFromCatalog(models, { role: 'conversation', riskTier: 'LOW' });
    expect(conv.modelId).toBe('gpt-6-luna');
    expect(conv.source).toBe('coordinator-auto');

    const rep = selectModelFromCatalog(models, { role: 'reporter', riskTier: 'LOW' });
    expect(rep.modelId).toBe('gpt-6-luna');

    // Explicit per-session override takes precedence
    const overridden = selectModelFromCatalog(models, {
      role: 'reviewer',
      riskTier: 'HIGH_ASSURANCE',
      explicitOverride: 'gpt-6-luna',
    });
    expect(overridden.modelId).toBe('gpt-6-luna');
    expect(overridden.source).toBe('explicit-override');
  });

  it('provides per-role GPT-6 defaults, model strengths/tradeoffs, and a compact Coordinator decision guide', async () => {
    expect(DEFAULT_ROLE_MODELS).toEqual({
      conversation: 'gpt-6-luna',
      coordinator: 'gpt-6.3-astra',
      executor: 'gpt-6.2-sol',
      reviewer: 'gpt-6.3-astra',
      reporter: 'gpt-6-luna',
    });

    const astraProfile = getModelProfile('gpt-6.3-astra');
    expect(astraProfile.costTier).toBe('high');
    expect(astraProfile.strengths.length).toBeGreaterThan(0);
    expect(astraProfile.tradeoffs.length).toBeGreaterThan(0);
    expect(astraProfile.recommendedFor).toContain('coordinator');

    const { models } = await fetchOpenAIModelCatalog('sk-test', baseURL);
    expect(getDefaultModelForRole('conversation', models).modelId).toBe('gpt-6-luna');
    expect(getDefaultModelForRole('coordinator', models).modelId).toBe('gpt-6.3-astra');
    expect(getDefaultModelForRole('executor', models).modelId).toBe('gpt-6.2-sol');

    const guide = formatModelCatalogForCoordinator(models, 8);
    expect(guide.length).toBeGreaterThanOrEqual(3);
    const guideIds = guide.map((g) => g.id);
    expect(guideIds).toContain('gpt-6.3-astra');
    expect(guideIds).toContain('gpt-6.2-sol');
    expect(guideIds).toContain('gpt-6-luna');
    expect(guideIds).not.toContain('text-embedding-3-small');
    expect(guideIds).not.toContain('whisper-1');
    for (const g of guide) {
      expect(g.strengths.length).toBeGreaterThan(0);
      expect(g.tradeoffs.length).toBeGreaterThan(0);
    }
  });
});
