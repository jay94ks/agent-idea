import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpenAIResponsesProvider, composeRolePrompt } from './index.js';

describe('M1B OpenAIResponsesProvider & Prompt Composition', () => {
  let baseURL = '';
  let server: ReturnType<typeof createServer>;
  let nextMode: 'tool_call' | 'refusal' | 'incomplete' | 'rate_limit' = 'tool_call';

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'POST' && req.url?.includes('/responses')) {
        if (nextMode === 'rate_limit') {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Rate limit exceeded', code: 'rate_limit_exceeded' } }));
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        const sendEvent = (type: string, data: Record<string, unknown>) => {
          res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        };

        sendEvent('response.created', { response: { id: 'resp_123' } });

        if (nextMode === 'refusal') {
          sendEvent('response.refusal.done', { refusal: 'Cannot comply with policy violation' });
          sendEvent('response.completed', { response: { id: 'resp_123' } });
          res.end();
          return;
        }

        if (nextMode === 'incomplete') {
          sendEvent('response.incomplete', { response: { id: 'resp_123', incomplete_details: { reason: 'max_output_tokens' } } });
          res.end();
          return;
        }

        sendEvent('response.output_text.delta', { delta: 'Checking ' });
        sendEvent('response.output_text.delta', { delta: 'contract.' });
        sendEvent('response.output_text.done', {});
        sendEvent('response.output_item.added', {
          item: { type: 'function_call', call_id: 'call_abc', name: 'workspace.read' },
        });
        sendEvent('response.function_call_arguments.done', {
          call_id: 'call_abc',
          name: 'workspace.read',
          arguments: JSON.stringify({ path: 'src/api.ts' }),
        });
        sendEvent('response.completed', {
          response: {
            id: 'resp_123',
            usage: {
              input_tokens: 120,
              output_tokens: 30,
              input_tokens_details: { cached_tokens: 80 },
            },
          },
        });
        res.end();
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

  it('streams text, validates completed tool arguments, and reports usage from mock Responses API', async () => {
    nextMode = 'tool_call';
    const provider = new OpenAIResponsesProvider({ apiKey: 'sk-test-mock', baseURL });
    const events = [];
    for await (const ev of provider.runTurn(
      {
        model: 'gpt-4.1-mini',
        instructions: 'System constitution',
        input: [{ role: 'user', content: 'Read src/api.ts' }],
        store: false,
      },
      new AbortController().signal,
    )) {
      events.push(ev);
    }

    const completed = events.find((e) => e.type === 'completed');
    expect(completed).toBeDefined();
    if (completed?.type === 'completed') {
      expect(completed.outputText).toBe('Checking contract.');
      expect(completed.toolCalls).toHaveLength(1);
      expect(completed.toolCalls[0]?.callId).toBe('call_abc');
      expect(completed.toolCalls[0]?.parsedArguments).toEqual({ path: 'src/api.ts' });
    }

    const usage = events.find((e) => e.type === 'usage');
    expect(usage).toEqual({
      type: 'usage',
      inputTokens: 120,
      outputTokens: 30,
      cachedTokens: 80,
    });
  });

  it('handles refusal, incomplete, and 429 rate-limit errors explicitly', async () => {
    const provider = new OpenAIResponsesProvider({ apiKey: 'sk-test-mock', baseURL });

    nextMode = 'refusal';
    const refusalEvents = [];
    for await (const ev of provider.runTurn(
      { model: 'gpt-4.1-mini', instructions: 'Sys', input: [{ role: 'user', content: 'x' }] },
      new AbortController().signal,
    )) {
      refusalEvents.push(ev);
    }
    expect(refusalEvents.some((e) => e.type === 'refusal')).toBe(true);

    nextMode = 'incomplete';
    const incEvents = [];
    for await (const ev of provider.runTurn(
      { model: 'gpt-4.1-mini', instructions: 'Sys', input: [{ role: 'user', content: 'x' }] },
      new AbortController().signal,
    )) {
      incEvents.push(ev);
    }
    expect(incEvents.some((e) => e.type === 'incomplete')).toBe(true);

    nextMode = 'rate_limit';
    const errEvents = [];
    for await (const ev of provider.runTurn(
      { model: 'gpt-4.1-mini', instructions: 'Sys', input: [{ role: 'user', content: 'x' }] },
      new AbortController().signal,
    )) {
      errEvents.push(ev);
    }
    const err = errEvents.find((e) => e.type === 'error');
    expect(err?.type === 'error' && err.retryable).toBe(true);
  });

  it('keeps stablePrefixHash identical across context epochs while updating dynamic suffix', () => {
    const p1 = composeRolePrompt({
      role: 'conversation',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 1 },
      projectConventions: 'Use TypeScript strict mode.',
      stablePinnedDocs: [{ ref: 'doc-1', content: 'API v1 spec' }],
      latestTurn: 'What is the status?',
    });

    const p2 = composeRolePrompt({
      role: 'conversation',
      contextEpoch: 2,
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 2 },
      projectConventions: 'Use TypeScript strict mode.',
      stablePinnedDocs: [{ ref: 'doc-1', content: 'API v1 spec' }],
      statusProjection: {
        projectId: 'proj-1',
        runtimeEpoch: 'epoch-1',
        asOfSeq: 5,
        asOfTime: 1000,
        pendingMutationsCount: 0,
        activeChecklists: [],
        activeMilestones: [],
        activeBlockers: [],
        touchedFilesSummary: ['src/a.ts'],
        stale: false,
      },
      latestTurn: 'Now add pagination.',
    });

    expect(p1.manifest.stablePrefixHash).toBe(p2.manifest.stablePrefixHash);
    expect(p1.instructions).toBe(p2.instructions);
    expect(p2.suffixMessages.some((m) => typeof m.content === 'string' && m.content.includes('READ_ONLY_STATUS_PROJECTION'))).toBe(true);
  });

  it('composes multimodal input_image and input_file parts while enforcing INV-11 InfoPolicy gating', () => {
    const composed = composeRolePrompt({
      role: 'executor',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 1 },
      latestTurn: 'Inspect screenshot and spec PDF',
      attachments: [
        {
          id: 'att-img',
          filename: 'ui.png',
          mimeType: 'image/png',
          dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          detail: 'high',
          policyAllowedForOpenAI: true,
        },
        {
          id: 'att-pdf',
          filename: 'spec.pdf',
          mimeType: 'application/pdf',
          dataUrl: 'data:application/pdf;base64,JVBERi0=',
          policyAllowedForOpenAI: true,
        },
        {
          id: 'att-secret',
          filename: 'secret.png',
          mimeType: 'image/png',
          dataUrl: 'data:image/png;base64,SECRET',
          policyAllowedForOpenAI: false,
        },
      ],
    });

    const userMsg = composed.suffixMessages.find((m) => m.role === 'user');
    expect(Array.isArray(userMsg?.content)).toBe(true);
    const parts = userMsg?.content as Array<{ type: string; image_url?: string; filename?: string; text?: string }>;
    expect(parts.some((p) => p.type === 'input_image' && p.image_url?.startsWith('data:image/png'))).toBe(true);
    expect(parts.some((p) => p.type === 'input_file' && p.filename === 'spec.pdf')).toBe(true);
    // INV-11: restricted attachment's raw dataUrl must NOT be included
    expect(JSON.stringify(parts)).not.toContain('SECRET');
    expect(parts.some((p) => p.type === 'input_text' && p.text?.includes('withheld by InfoPolicy'))).toBe(true);
  });

  it('embeds Think-in-English / Report-in-Project-Language policy, static catalogs in prefix, and rolling priorMessages', () => {
    const p = composeRolePrompt({
      role: 'reporter',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 1 },
      thinkInEnglish: true,
      reportLanguage: 'ko',
      availableSkills: [
        { id: 'sk-b', name: 'Skill B', description: 'b', skillMdPath: '/b', revision: '1' },
        { id: 'sk-a', name: 'Skill A', description: 'a', skillMdPath: '/a', revision: '1' },
      ],
      priorMessages: [
        { role: 'user', content: 'Summarize wave 1.' },
        { role: 'assistant', content: 'Wave 1 verified.' },
      ],
      latestTurn: 'Now summarize wave 2.',
    });

    expect(p.instructions).toContain('Pipeline Language Policy');
    expect(p.instructions).toContain('canonical English');
    expect(p.instructions).toContain('Korean (ko)');
    expect(p.instructions).toContain('SKILLS_CATALOG_READONLY');
    expect(p.instructions.indexOf('sk-a')).toBeLessThan(p.instructions.indexOf('sk-b'));
    expect(p.suffixMessages[0]).toEqual({ role: 'user', content: 'Summarize wave 1.' });
    expect(p.suffixMessages[1]).toEqual({ role: 'assistant', content: 'Wave 1 verified.' });

    const execP = composeRolePrompt({
      role: 'executor',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      thinkInEnglish: true,
      reportLanguage: 'ko',
      latestTurn: 'Implement widget.',
    });
    expect(execP.instructions).toContain('Think in English');
    expect(execP.instructions).toContain('Korean (ko)');

    // Stable prefix hash matches when catalogs are passed in a different order
    const pReordered = composeRolePrompt({
      role: 'reporter',
      contextEpoch: 2,
      ownershipEpoch: 1,
      generationVector: { 'chk-1': 2 },
      thinkInEnglish: true,
      reportLanguage: 'ko',
      availableSkills: [
        { id: 'sk-a', name: 'Skill A', description: 'a', skillMdPath: '/a', revision: '1' },
        { id: 'sk-b', name: 'Skill B', description: 'b', skillMdPath: '/b', revision: '1' },
      ],
      latestTurn: 'Different turn',
    });
    expect(pReordered.manifest.stablePrefixHash).toBe(p.manifest.stablePrefixHash);
  });
});
