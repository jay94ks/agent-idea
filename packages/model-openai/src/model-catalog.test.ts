import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  fetchOpenAIModelCatalog,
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
              { id: 'astra', owned_by: 'openai' },
              { id: 'gpt-4.1-mini', owned_by: 'openai' },
              { id: 'gpt-4.1', owned_by: 'openai' },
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

  it('fetches all models returned by /v1/models without restricting or filtering IDs', async () => {
    const res = await fetchOpenAIModelCatalog('sk-test', baseURL);
    expect(res.fromLiveApi).toBe(true);
    const ids = res.models.map((m) => m.id);
    expect(ids).toEqual([
      'astra',
      'gpt-4.1',
      'gpt-4.1-mini',
      'o4-mini',
      'text-embedding-3-small',
      'whisper-1',
    ]);
  });

  it('Coordinator automatically selects models by role & riskTier, and respects explicit overrides', async () => {
    const { models } = await fetchOpenAIModelCatalog('sk-test', baseURL);

    // HIGH_ASSURANCE reviewer -> reasoning model (o4-mini)
    const rev = selectModelFromCatalog(models, { role: 'reviewer', riskTier: 'HIGH_ASSURANCE' });
    expect(rev.modelId).toBe('o4-mini');
    expect(rev.source).toBe('coordinator-auto');

    // LOW conversation -> fast model (gpt-4.1-mini)
    const conv = selectModelFromCatalog(models, { role: 'conversation', riskTier: 'LOW' });
    expect(conv.modelId).toBe('gpt-4.1-mini');
    expect(conv.source).toBe('coordinator-auto');

    // STANDARD executor -> balanced model (astra or gpt-4.1)
    const exec = selectModelFromCatalog(models, { role: 'executor', riskTier: 'STANDARD' });
    expect(['astra', 'gpt-4.1']).toContain(exec.modelId);
    expect(exec.source).toBe('coordinator-auto');

    // Explicit per-session override takes precedence
    const overridden = selectModelFromCatalog(models, {
      role: 'reviewer',
      riskTier: 'HIGH_ASSURANCE',
      explicitOverride: 'gpt-4.1-mini',
    });
    expect(overridden.modelId).toBe('gpt-4.1-mini');
    expect(overridden.source).toBe('explicit-override');
  });
});
