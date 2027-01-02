import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCanonicalToolProfile, OpenAIResponsesProvider, type ModelTurnRequest, type ToolCallItem } from '@agent-idea/model-openai';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { ReviewReads } from '../../apps/backend/src/review-reads.js';

const projectId = 'review-reads';
const path = 'study.md';
const paper = Array.from({ length: 256 }, (_, i) => 'Observation ' + (i + 1) + ' excludes rotation.').join('\n');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const call = (callId: string, args: object = {}, name = 'workspace.read'): ToolCallItem => ({
  name, callId, parsedArguments: args, argumentsJson: JSON.stringify(args),
});
const complete = (toolCalls: ToolCallItem[]) =>
  ({ type: 'completed' as const, responseId: 'fixture', toolCalls, outputText: '' });
const verdict = () => complete([call('submit', { verdict: 'PARTIAL', summary: 'Independent check pending.' }, 'review.submit_verdict')]);
const outputs = (request: ModelTurnRequest) => Object.fromEntries(request.input.flatMap(row =>
  'type' in row && row.type === 'function_call_output' ? [[row.call_id, row.output]] : [])) as Record<string, string>;

afterEach(() => { vi.restoreAllMocks(); });

describe('Reviewer reads for one independent wave (D-4.68)', () => {
  it('offers optional line selection and a full refresh only on the reviewer read tools', () => {
    for (const role of ['reviewer', 'executor', 'reporter', 'coordinator', 'conversation'] as const) {
      const reads = getCanonicalToolProfile(role).tools.filter(t => t.name === 'workspace.read' || t.name === 'documents.read');
      if (role === 'reviewer') expect(reads).toHaveLength(2);
      for (const tool of reads) {
        const schema = tool.parameters as { properties: Record<string, unknown>; required: string[] };
        if (role === 'reviewer') {
          expect(schema.properties).toMatchObject({ refresh: { type: 'boolean' }, startLine: { type: 'integer', minimum: 1 } });
          expect(schema.required).toEqual([tool.name === 'workspace.read' ? 'path' : 'docRef']);
        } else {
          expect(schema.properties).not.toHaveProperty('refresh');
          expect(schema.properties).not.toHaveProperty('startLine');
        }
      }
    }
  });

  it('checks every access, suppresses unchanged repeats after compaction and refreshes on request or changes', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network'));
    const dir = mkdtempSync(join(tmpdir(), 'review-reads-'));
    const targetDir = mkdtempSync(join(tmpdir(), 'review-source-'));
    const handler = new BackendIpcHandler(dir);
    const backend = handler as unknown as {
      credentials: { openai: string | null };
      runLiveRoleSession(p: object): Promise<{ steps: Array<{ status: string }> }>;
    };
    try {
      const opened = await handler.handle({ type: 'PROJECT_OPEN_FOLDER', id: 'open', projectId, name: projectId, targetDir });
      expect(opened.ok).toBe(true);
      const root = (opened.data as { project: { source: { managedWorkspaceRef: string } } }).project.source.managedWorkspaceRef;
      const file = join(root, path);
      const updated = paper + '\nA new assumption.';
      writeFileSync(file, paper);
      backend.credentials.openai = 'offline-fixture';
      const requests: ModelTurnRequest[] = [];
      const compactions: string[] = [];
      vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
        if (request.instructions.includes('context compactor')) {
          compactions.push(JSON.stringify(request.input));
          yield complete([]);
          return;
        }
        requests.push(structuredClone(request));
        switch (requests.length) {
          case 1: yield complete([call('first', { path })]); break;
          case 2:
            yield { type: 'usage', inputTokens: 1_000_000, cachedTokens: 0, outputTokens: 2 };
            yield complete([call('before', { path })]); break;
          case 3:
            yield complete([call('repeat', { path }), call('section', { path, startLine: 101 }), call('full', { path, refresh: true })]);
            break;
          case 4:
            writeFileSync(file, updated);
            yield complete([call('changed', { path })]); break;
          case 5:
            rmSync(file);
            yield complete([call('missing', { path })]); break;
          case 6:
            writeFileSync(file, updated);
            yield complete([call('restored', { path })]); break;
          case 8: yield complete([call('next-wave', { path })]); break;
          default: yield verdict();
        }
      });
      const turn = { projectId, sessionId: 'review', role: 'reviewer', latestTurn: 'Review the paper.', maxRounds: 8 };
      const result = await backend.runLiveRoleSession(turn);
      await backend.runLiveRoleSession(turn);
      expect(requests).toHaveLength(9);
      expect(compactions).toHaveLength(1);
      expect(compactions[0]).not.toContain('Observation 101');
      expect(outputs(requests[1]!).first).toBe(paper);
      const after = outputs(requests[3]!);
      expect(Buffer.byteLength(after.repeat!)).toBeLessThan(Buffer.byteLength(paper) / 10);
      expect(JSON.parse(after.repeat!)).toMatchObject({ status: 'UNCHANGED', textSha256: digest(paper), lines: 256 });
      expect(JSON.parse(after.section!)).toMatchObject({ startLine: 101, text: paper.split('\n').slice(100, 140).join('\n') });
      expect(after.full).toBe(paper);
      const rebuilt = JSON.stringify(requests[2]!.input);
      expect(rebuilt).toContain('startLine');
      expect(rebuilt).toContain(digest(paper));
      expect(rebuilt).not.toContain('Observation 101');
      expect(outputs(requests[4]!).changed).toBe(updated);
      expect(outputs(requests[5]!).missing).not.toContain('Observation 101');
      expect(result.steps.filter(s => s.status === 'failed')).toHaveLength(1);
      expect(outputs(requests[6]!).restored).toBe(updated);
      expect(outputs(requests[8]!)['next-wave']).toBe(updated);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      backend.credentials.openai = null;
      handler.shutdown();
      for (const folder of [dir, targetDir]) rmSync(folder, { recursive: true, force: true });
    }
  });

  it('never treats sections, changed document bindings or failed reads as previously returned full text', () => {
    const reads = new ReviewReads();
    let index = 0;
    const doc = (ref: string, args: object = {}, ok = true) => reads.project(
      call('doc', { docRef: 'checklist', ...args }, 'documents.read'),
      { ok, output: ok ? paper : 'DENIED', documentReadRef: ref }, ++index,
    );
    const original = '.agent-idea/docs/checklists/original.md';
    const revised = '.agent-idea/docs/checklists/revised.md';
    expect(JSON.parse(doc(original, { startLine: 255 })!.output)).toMatchObject({
      status: 'SECTION', text: paper.split('\n').slice(-2).join('\n'), truncated: false,
    });
    expect(doc(original)).toBeUndefined();
    expect(JSON.parse(doc(original)!.output)).toMatchObject({ status: 'UNCHANGED', matchingFullRead: 2 });
    expect(doc(revised)).toBeUndefined();
    expect(doc(revised, {}, false)).toBeUndefined();
    expect(doc(revised)).toBeUndefined();
    expect(doc(revised, { refresh: true, startLine: 10 })).toBeUndefined();
    expect(doc(revised, { startLine: 999 })!.includesContent).toBe(false);
    expect(JSON.stringify(reads)).toBe('{}');
  });

  it('bounds long line windows and keeps at most 24 fingerprints for large results', () => {
    const reads = new ReviewReads();
    const run = (name: string, output: string, args: object = {}) =>
      reads.project(call(name, { path: name, ...args }), { ok: true, output }, 1);
    const sample = 'x'.repeat(4095);
    expect(run('small', sample)).toBeUndefined();
    expect(run('small', sample)).toBeUndefined();
    const section = run('long', sample + '🌕' + 'y'.repeat(8), { startLine: 1 })!;
    expect(JSON.parse(section.output)).toMatchObject({ text: sample, truncated: true });
    for (let i = 0; i < 25; i++) expect(run('file' + i, paper)).toBeUndefined();
    expect(run('file1', paper)?.output).toContain('UNCHANGED');
    expect(run('file0', paper)).toBeUndefined();
  });
});
