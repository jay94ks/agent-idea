import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { composeRolePrompt } from '@agent-idea/model-openai';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { renderMarkdownToSafeHtml } from '../../apps/desktop/src/utils/markdown.js';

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

describe('Unified Markdown Rendering & Chat Message Deduplication', () => {
  it('renders GFM headings, tables, code blocks, blockquotes, task lists, safe links, and escapes XSS', () => {
    const md = [
      '## Status Report',
      '',
      'Summary with **bold**, *italic*, ~~old~~, and `code.ts`.',
      '',
      '| Check | Result |',
      '| :--- | ---: |',
      '| Tests | PASS |',
      '',
      '> Advisory note',
      '',
      '- [x] Done item',
      '- [ ] Pending item',
      '',
      '```ts',
      'const x = "<script>alert(1)</script>";',
      '```',
      '',
      '[Safe](https://example.com) and [Evil](javascript:alert(1)) and <img src=x onerror=alert(2)>',
    ].join('\n');

    const html = renderMarkdownToSafeHtml(md);
    expect(html).toContain('<h2 class="md-heading md-h2">Status Report</h2>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<del>old</del>');
    expect(html).toContain('<code class="md-code">code.ts</code>');
    expect(html).toContain('<table class="md-table">');
    expect(html).toContain('text-align:right');
    expect(html).toContain('<blockquote class="md-blockquote">Advisory note</blockquote>');
    expect(html).toContain('type="checkbox" disabled checked');
    expect(html).toContain('md-code-lang">ts</span>');
    expect(html).toContain('data-copy-code="1"');
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('<img src=x');
  });

  it('persists Markdown deskSummary, returns authoritative messages on CHAT_SEND, and suppresses rapid duplicate user rows', async () => {
    const appDataRoot = makeTempDir('agent-idea-dedupe-data-');
    const projDir = makeTempDir('agent-idea-dedupe-proj-');
    mkdirSync(projDir, { recursive: true });

    const handler = new BackendIpcHandler(appDataRoot);
    const openRes = await handler.handle({
      id: 'op-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-dedupe',
      name: 'dedupe-demo',
      targetDir: projDir,
    });
    expect(openRes.ok).toBe(true);
    const openData = openRes.data as { deskSummary: string; messages: Array<{ id: string; role: string; text: string }> };
    expect(openData.deskSummary).toContain('### Project Ready');
    expect(openData.messages).toHaveLength(1);

    const ch1 = await handler.handle({
      id: 'ch-1',
      type: 'CHAT_SEND',
      projectId: 'proj-dedupe',
      text: 'Build a clean status table',
    });
    expect(ch1.ok).toBe(true);
    const d1 = ch1.data as { assistantMessageId: string; messages: Array<{ id: string; role: string; text: string }> };
    expect(d1.assistantMessageId).toBeTruthy();
    expect(d1.messages).toHaveLength(3); // desk init + 1 user + 1 assistant

    // Rapid duplicate retry with identical text does not create a second user row
    const ch2 = await handler.handle({
      id: 'ch-2',
      type: 'CHAT_SEND',
      projectId: 'proj-dedupe',
      text: 'Build a clean status table',
    });
    expect(ch2.ok).toBe(true);
    const d2 = ch2.data as { messages: Array<{ id: string; role: string; text: string }> };
    const userCount = d2.messages.filter((m) => m.role === 'user').length;
    expect(userCount).toBe(1);
    handler.shutdown();
  });

  it('includes canonical GFM Markdown formatting guidance for human-facing roles in prompt-composer', () => {
    const conv = composeRolePrompt({
      role: 'conversation',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      thinkInEnglish: true,
      reportLanguage: 'ko',
      latestTurn: 'Hello',
    });
    const rep = composeRolePrompt({
      role: 'reporter',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      thinkInEnglish: true,
      reportLanguage: 'ko',
      latestTurn: 'Report',
    });
    expect(conv.instructions).toContain('GitHub-Flavored Markdown');
    expect(rep.instructions).toContain('GitHub-Flavored Markdown');
  });
});
