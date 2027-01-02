import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIResponsesProvider, type ModelTurnRequest, type ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { ResearchToolEvidence } from '../../apps/backend/src/research-tool-evidence.js';

afterEach(() => { vi.restoreAllMocks(); });

function call(name: string, callId: string, args: object): ToolCallItem {
  return { name, callId, parsedArguments: args, argumentsJson: JSON.stringify(args) };
}
const completed = (toolCalls: ToolCallItem[], outputText = 'fixture') =>
  ({ type: 'completed' as const, responseId: 'mock', outputText, toolCalls });

function evidenceRow(request: ModelTurnRequest) {
  return request.input.flatMap(row => 'role' in row && row.role === 'user' && typeof row.content === 'string' &&
    row.content.startsWith('RESEARCH_TOOL_EVIDENCE\n') ? [row.content] : []).at(-1);
}

const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const observations = (study: ResearchToolEvidence) => JSON.parse(study.executorContext('author').split('\n').at(-1)!);

describe('Safe search excerpts after compaction (D-4.68)', () => {
  function search(result: string, hasSummary = true) {
    const study = new ResearchToolEvidence('audit').start(1).bindExecutor('author');
    const id = 'WS-0123456789abcdef';
    const sources = ['https://example.org/paper'];
    study.record('builtin.web_search', {
      ok: true, searchReceipt: { id, hasSummary, sourceSha256: sources.map(digest) },
      output: JSON.stringify({ receiptId: id, query: 'unpublished phrase', result, sources }),
    });
    return observations(study).searches[0];
  }

  it('keeps one intact claim when another sentence or paragraph cannot be replayed', () => {
    const claim = '초기 조건에 따라 낙하 시간이 달라집니다.';
    expect(search(claim + ' Compare \\(E=1\\) and \\(E<1\\).').excerpt).toBe(claim);
    expect(search('Equation: \\[x^{3/2}\\]\n\n' + claim).excerpt).toBe(claim);
    expect(search('Query: unpublished phrase\n\n' + claim).excerpt).toBe(claim);
    expect(search('File /home/person/draft.md\n\n' + claim).excerpt).toBe(claim);
    expect(search('Authorization: Bearer abc123456789012\n\n' + claim).excerpt).toBe(claim);
    expect(search('The ratio was 1/2. See https://example.org/raw(a)?key=hidden.').excerpt)
      .toBe('The ratio was 1/2. See [link]');
    expect(search(claim, false).excerpt).toBeUndefined();
  });

  it('keeps only checked links if no safe standalone prose is available', () => {
    for (const text of [
      'The value is \\(E=1\\) for this case.', 'API_KEY:\nA private value follows.',
      'Bearer: short\nHeader continued here.', 'Mixed UNPUBLISHED \n phrase here.',
      'Mixed unpublished\n\nphrase here.', 'Query: ＵＮＰＵＢＬＩＳＨＥＤ phrase.',
      'Query: unpublished phrase. More text follows on this line.',
      'Path: /home/user/a.md, including the draft.', 'View C:\\folder\\doc.md.',
      'The result is in docs/private.md.', 'See https://example.org/raw(a)?key=hidden.',
      'Text without a clear boundary\n\\(x=0\\)', 'x'.repeat(8001),
    ]) {
      const row = search(text);
      expect(row.references).toEqual([{ position: 1, url: 'https://example.org/paper' }]);
      expect(row.excerpt, text.slice(0, 80)).toBeUndefined();
    }
  });
});

describe('Calculation receipts after compaction (D-4.71)', () => {
  it('accounts for three successful calls when only two excerpts survive, across attempts and a failure', () => {
    const study = new ResearchToolEvidence('audit').start(1).bindExecutor('author');
    const calculate = (output: string, code: string, ok = true) => study.record('builtin.code_interpreter', {
      ok, output: JSON.stringify({ executed: true, output, evidence: 'logs' }),
    }, { code });
    calculate('t = 0.152106', 'private calculation A');
    calculate('unsafe partial 10', 'failed calculation B', false);
    study.start(2);
    calculate('x = 0.42018', 'private calculation C');
    calculate('password=secret 73', 'private calculation D');
    const data = observations(study);
    expect(data.calculationCounts).toEqual({ completed: 3, failed: 1, omittedExcerpts: 1, omittedReceipts: 0 });
    expect(data.calculationReceipts).toEqual([
      { attempt: 1, order: 1, codeSha256: digest('private calculation A'), excerpt: 'kept' },
      { attempt: 2, order: 3, codeSha256: digest('private calculation C'), excerpt: 'kept' },
      { attempt: 2, order: 4, codeSha256: digest('private calculation D'), excerpt: 'unavailable' },
    ]);
    expect(data.calculations.map((c: { excerpt: string }) => c.excerpt)).toEqual(['t = 0.152106', 'x = 0.42018']);
    expect(study.executorContext('author')).not.toMatch(/private calculation|unsafe partial|password|secret 73/);
    expect(study.executorContext('author')).not.toContain(digest('failed calculation B'));
    expect(ResearchToolEvidence.context([study])).not.toContain(digest('private calculation D'));
    expect(JSON.stringify(study)).not.toContain('calculationReceipts');
    study.bindExecutor('replacement');
    expect(study.executorContext('replacement')).toBe('');
  });

  it('keeps only allowlisted metadata for successful calls without a usable payload', () => {
    const study = new ResearchToolEvidence('audit').start(2).bindExecutor('author');
    const code = 'print("private code")';
    for (const output of [
      undefined, '{malformed', 'x'.repeat(131073),
      JSON.stringify({ executed: false, evidence: 'logs', output: '88' }),
      JSON.stringify({ executed: true, evidence: 'forged', output: '99' }),
      JSON.stringify({ executed: true, evidence: 'response', output: 'no numeric result' }),
    ]) study.record('builtin.code_interpreter', { ok: true, output }, { code });
    study.record('builtin.code_interpreter', { ok: true, output: JSON.stringify({
      executed: true, output: '420', evidence: 'response',
    }) });
    const data = observations(study);
    expect(data.calculationCounts).toEqual({ completed: 7, failed: 0, omittedExcerpts: 7, omittedReceipts: 0 });
    expect(data.calculations).toEqual([]);
    expect(data.calculationReceipts).toEqual(Array.from({ length: 7 }, (_, i) => ({
      attempt: 2, order: i + 1, excerpt: 'unavailable', ...(i < 6 ? { codeSha256: digest(code) } : {}),
    })));
    expect(study.executorContext('author')).not.toMatch(/private code|malformed|forged|numeric result/);
  });
});

describe('Caller-only research observations (D-4.67)', () => {
  it('retains attempt-specific evidence without replaying queries, code, credentials or unverified URLs', () => {
    const study = new ResearchToolEvidence('audit').start(1).bindExecutor('author');
    const id = 'WS-0123456789abcdef';
    const sources = [
      'https://example.org/paper', 'https://example.org/?access=foo', 'https://user:pass@example.org/body',
      'https://example.org/lecture.pdf#page=196', 'https://example.org/spoof', 'https://example.internal/docs',
    ];
    const sourceSha256 = sources.map(digest);
    sourceSha256[4] = digest('not this link');
    study.record('builtin.web_search', { ok: true, searchReceipt: { id, hasSummary: true, sourceSha256 },
      output: JSON.stringify({ receiptId: id, sources, query: 'unpublished phrase',
        result: 'The time depends on initial conditions. See https://example.org/not-in-receipt' }) });
    const code = 'print(infall_time())';
    const calculate = (text: string, ok = true) => study.record('builtin.code_interpreter', {
      ok, output: JSON.stringify({ executed: true, output: text, evidence: 'logs' }),
    }, { code });
    calculate('65.676189 μs');
    calculate('sk-ant-do-not-keep-1234567890');
    calculate('42 password=lost');
    calculate('bad 91', false);
    calculate('Path /home/tmp/real-name 95');
    calculate('C:\\Users\\example 99');
    calculate('EXAMPLE_KEY=abc123');
    calculate(code + ' 125');
    study.record('builtin.code_interpreter', { ok: true, output: '{malformed' }, { code });
    study.start(2).bindExecutor('author');
    const data = observations(study);
    expect(data.searches).toEqual([{ attempt: 1, receiptId: id,
      excerpt: 'The time depends on initial conditions. See [link]', references: [
        { position: 1, url: sources[0] }, { position: 4, url: sources[3] },
      ] }]);
    expect(data.calculations).toEqual([{ attempt: 1, evidence: 'logs', excerpt: '65.676189 μs', codeSha256: digest(code) }]);
    expect(study.executorContext('author')).not.toMatch(/unpublished|print\(|tmp|spoof|do-not-keep|Users/);
    expect(study.executorContext('other')).toBe('');
    expect(JSON.stringify(study)).not.toMatch(/65\.676|initial conditions|author|example\.org/);
    expect(ResearchToolEvidence.context([study])).not.toMatch(/65\.676|initial conditions|example\.org/);
    study.bindExecutor('other').bindExecutor('author');
    expect(study.executorContext('author')).toBe('');
    expect(ResearchToolEvidence.context([study])).toContain(id);
  });

  it('distinguishes repeated retrieval from review and retires earlier digests, absolute paths and failed reads', () => {
    const study = new ResearchToolEvidence('audit').start(1).bindExecutor('author');
    const read = (path: string, output = 'file body', ok = true) => study.record('workspace.read', { ok, output }, { path });
    for (let i = 0; i < 53; i++) read('godot/internal.gd');
    study.start(2);
    for (let i = 0; i < 71; i++) read('./godot/internal.gd');
    expect(observations(study).reads).toEqual([{
      path: 'godot/internal.gd', textSha256: digest('file body'), lastAttempt: 2, reads: 124,
    }]);
    read('godot/internal.gd', 'changed');
    read('godot/internal.gd', 'unobserved', false);
    for (const path of ['/home/host', 'C:\\users\\example', '../user', '.agent-idea/secret', '.env', 'sub/../../path']) read(path);
    expect(observations(study)).toMatchObject({ reads: [{
      path: 'godot/internal.gd', textSha256: digest('changed'), lastAttempt: 2, reads: 1,
    }], omittedReads: 130 });
    expect(study.executorContext('author')).not.toMatch(/changed|unobserved|file body/);
  });

  it('bounds separate result categories and keeps each latest observation under pressure', () => {
    const study = new ResearchToolEvidence('audit').start(1).bindExecutor('author');
    for (let i = 0; i < 40; i++) {
      const id = 'WS-' + String(i).padStart(16, '0');
      const text = String(i) + ' 표본'.repeat(400);
      study.record('workspace.read', { ok: true, output: text }, { path: '한'.repeat(170) + i + '.md' });
      study.record('builtin.web_search', { ok: true, searchReceipt: { id, hasSummary: true, sourceSha256: [] },
        output: JSON.stringify({ receiptId: id, sources: [], result: text }) });
      study.record('builtin.code_interpreter', { ok: true,
        output: JSON.stringify({ executed: true, output: text, evidence: 'response' }) }, { code: 'print(sample)' });
    }
    const data = observations(study);
    expect(Buffer.byteLength(JSON.stringify(data))).toBeLessThanOrEqual(16 * 1024);
    expect(data.calculationReceipts).toHaveLength(8);
    expect(data.calculationCounts).toEqual({
      completed: 40, failed: 0, omittedReceipts: 32, omittedExcerpts: 40 - data.calculations.length,
    });
    expect(data.calculationReceipts[0]).toMatchObject({ order: 33, excerpt: 'budget' });
    expect(data.calculationReceipts.at(-1)).toMatchObject({ order: 40, excerpt: 'kept' });
    expect(data.reads.length).toBeLessThanOrEqual(24);
    expect(data.reads.at(-1).path).toMatch(/39\.md$/);
    for (const rows of [data.searches, data.calculations]) {
      expect(rows.length).toBeLessThanOrEqual(8);
      expect(rows.at(-1).excerpt).toMatch(/^39 표본.*…$/);
      expect(rows.at(-1).excerpt.length).toBeLessThanOrEqual(320);
    }
  });
});

describe('Research tool evidence for the assigned work (D-4.66)', () => {
  it('limits search references, separates failures and never infers non-use from missing data', () => {
    const study = new ResearchToolEvidence('study').start(1);
    const write = (i: number, ok: boolean, hash: string[] = []) => study.record('builtin.web_search', {
      ok, searchReceipt: { id: 'WS-' + String(i).padStart(16, '0'), hasSummary: true, sourceSha256: hash },
    });
    for (let i = 0; i < 25; i++) write(i, true, ['private']);
    study.start(2);
    write(25, true);
    write(26, false);
    study.record('builtin.code_interpreter', { ok: false });
    expect(study.record('workspace.write', { ok: true })).toBe(false);
    const text = ResearchToolEvidence.context([study]);
    expect(text.match(/WS-\d{16}/g)).toHaveLength(24);
    expect(text).not.toMatch(/private|WS-000000000000000[01]|WS-0000000000000026/);
    expect(text).toContain('Completed searches without listed IDs: 2');
    expect(text).toContain('"attempt":2,"web_search":{"completed":1,"failed":1},"code_interpreter":{"completed":0,"failed":1}');
    expect(text).toContain('"receiptId":"WS-0000000000000025","sources":0,"hasSummary":true}');
    expect(text).toContain('cannot establish that a tool was never run');
    expect(ResearchToolEvidence.context([new ResearchToolEvidence('other').start(1)])).not.toContain('WS-');
    expect(ResearchToolEvidence.context([new ResearchToolEvidence('/private/source').start(1)])).not.toContain('private');
    expect(ResearchToolEvidence.context([])).toBe('');
  });

  it('restores four searches and two calculations for both roles after compaction and a corrective attempt', async () => {
    const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
    const projectId = 'study-fixture';
    const dir = mkdtempSync(join(tmpdir(), 'receipt-study-'));
    const targetDir = mkdtempSync(join(tmpdir(), 'receipt-source-'));
    const handler = new BackendIpcHandler(dir);
    const backend = handler as unknown as {
      credentials: { openai: string | null };
      runtimes: Map<string, { runtime: ProjectRuntime }>;
      runLiveProjectPipeline(id: string): Promise<void>;
      runLiveRoleSession(turn: { role: string; workingContext?: string }): Promise<unknown>;
    };
    try {
      const open = await handler.handle({ type: 'PROJECT_OPEN_FOLDER', id: 'open', projectId, name: projectId, targetDir });
      expect(open.ok).toBe(true);
      writeFileSync(join(targetDir, 'internal.gd'), 'PRIVATE_BODY');
      backend.credentials.openai = 'fixture-no-network';
      const runtime = backend.runtimes.get(projectId)!.runtime;
      await runtime.commitDurableMutation('source', 'fx', 'CHECKLIST_COMMITTED', 'controller', {
        checklist: { id: 'fx', subject: 'Research the topic.', reasonId: 'source', generation: 3, state: 'NEW',
          activity: 'INVESTIGATE', requiresSourceChange: false },
      });
      await runtime.commitDurableMutation('ms', 'study', 'MILESTONE_UPSERTED', 'controller', {
        milestone: { id: 'study', state: 'PLANNED', revision: 2, ownerCoordinatorId: 'coord-' + projectId,
          ownershipEpoch: 1, workGroupId: 'wg', dependencyIds: [], targetChecklistGenerations: { fx: 3 } },
      });
      const searches = Array.from({ length: 4 }, (_, i) => {
        const mixed = 'Conditions change the result.\n\nDerivation: \\(x^{3/2}\\).\n\nPRIVATE_QUERY';
        net.mockResolvedValueOnce(Response.json({ output_text: i === 3 ? mixed : 'PRIVATE_ANSWER', output: [{
          type: 'web_search_call', status: 'completed', action: { sources: [
            { url: 'https://example.org/PRIVATE_SOURCE' }, { url: 'https://example.org/second' },
          ] },
        }] }));
        return call('builtin.web_search', 'search-' + i, { query: 'PRIVATE_QUERY' });
      });
      const calculations = Array.from({ length: 2 }, (_, i) => {
        net.mockResolvedValueOnce(Response.json({ output: [{ type: 'code_interpreter_call', status: 'completed',
          outputs: [{ type: 'logs', logs: i === 1 ? '65.676189 μs' : 'PRIVATE_LOG' }] }] }));
        return call('builtin.code_interpreter', 'calc-' + i, { code: 'print("PRIVATE_CODE")' });
      });
      const authors: ModelTurnRequest[] = [], reviewers: ModelTurnRequest[] = [];
      const summaries: string[] = [];
      const roles = vi.spyOn(backend, 'runLiveRoleSession');
      vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
        if (request.instructions.includes('context compactor')) {
          summaries.push(JSON.stringify(request.input));
          yield completed([], JSON.stringify({ lastCompletedAction: 'No tools were used.' }));
          return;
        }
        const author = request.tools?.some(t => t.name === 'execution.checkpoint');
        const reviewer = request.tools?.some(t => t.name === 'review.submit_verdict');
        if (author || reviewer) {
          const turns = author ? authors : reviewers;
          turns.push(structuredClone(request));
          if (turns.length === 1) {
            yield { type: 'usage' as const, inputTokens: 1_000_000, outputTokens: 1, cachedTokens: 0 };
            yield completed(author ? [...searches, ...calculations, call('workspace.read', 'read', { path: 'internal.gd' })]
              : [call('documents.list', 'inspect', {})]);
            return;
          }
          // Re-compact an already rebuilt history on the corrective attempt.
          if (author && turns.length === 3) {
            yield { type: 'usage' as const, inputTokens: 1_000_000, outputTokens: 1, cachedTokens: 0 };
            yield completed([call('workspace.read', 'read-again', { path: 'internal.gd' })]);
            return;
          }
        }
        // Missing authored HANDOFF and verdict deliberately force the normal PARTIAL retry.
        yield completed([]);
      });
      await backend.runLiveProjectPipeline(projectId);
      expect(net).toHaveBeenCalledTimes(6);
      expect(summaries).toHaveLength(3);
      expect(summaries[0]).not.toMatch(/PRIVATE_|WS-[a-f0-9]{16}|RESEARCH_TOOL_EVIDENCE/);
      expect(summaries.join('\n')).not.toMatch(/PRIVATE_|RESEARCH_OBSERVATIONS|65\.676189|Conditions change/);
      const restored = evidenceRow(authors[1]!)!;
      expect(restored).toContain('"attempt":1,"web_search":{"completed":4,"failed":0},"code_interpreter":{"completed":2,"failed":0}');
      expect(restored.match(/"sourcePositions":\[1,2\]/g)).toHaveLength(4);
      const ids = restored.match(/WS-[a-f0-9]{16}/g);
      expect(ids).toHaveLength(4);
      expect(JSON.stringify(authors[1]!.input)).not.toContain('PRIVATE_');
      for (const request of [authors[1]!, authors[2]!, authors[3]!]) {
        const restoredObservations = request.input.filter(row => 'role' in row && row.role === 'user' &&
          typeof row.content === 'string' && row.content.startsWith('RESEARCH_OBSERVATIONS\n'));
        expect(restoredObservations).toHaveLength(1);
        const text = JSON.stringify(restoredObservations);
        expect(text).toContain('calculationReceipts');
        expect(text).toContain(digest('print("PRIVATE_CODE")'));
        expect(text).toContain('unavailable');
        expect(text).toContain('Conditions change the result.');
        expect(text).not.toContain('Derivation');
        expect(text).toContain('65.676189 μs');
        expect(text).toContain('https://example.org/second');
        expect(text).toContain(digest('PRIVATE_BODY'));
        expect(text).not.toContain('PRIVATE_');
      }
      expect(JSON.stringify(reviewers)).not.toMatch(/RESEARCH_OBSERVATIONS|65\.676189|Conditions change/);
      expect(JSON.stringify(reviewers)).not.toContain(digest('print("PRIVATE_CODE")'));
      expect(evidenceRow(reviewers[1]!)).toEqual(restored);
      const retry = evidenceRow(authors[2]!)!;
      expect(retry.match(/WS-[a-f0-9]{16}/g)).toEqual(ids);
      expect(retry).toContain('"attempt":2,"web_search":{"completed":0,"failed":0},"code_interpreter":{"completed":0,"failed":0}');
      const reviews = roles.mock.calls.map(([turn]) => turn).filter(t => t.role === 'reviewer');
      expect(reviews[0]?.workingContext).toContain(restored);
      expect(reviews[1]?.workingContext).toContain(retry);
      expect(JSON.stringify(reviews)).not.toContain('PRIVATE_');
      expect(runtime.getState().milestones.study?.reviewVerdict).toBe('PARTIAL');
    } finally {
      backend.credentials.openai = null;
      handler.shutdown();
      for (const path of [dir, targetDir]) rmSync(path, { recursive: true, force: true });
    }
  });
});
