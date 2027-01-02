import { mkdtempSync, rmSync } from 'node:fs';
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
        net.mockResolvedValueOnce(Response.json({ output_text: 'PRIVATE_ANSWER', output: [{
          type: 'web_search_call', status: 'completed', action: { sources: [
            { url: 'https://example.org/PRIVATE_SOURCE' }, { url: 'https://example.org/second' },
          ] },
        }] }));
        return call('builtin.web_search', 'search-' + i, { query: 'PRIVATE_QUERY' });
      });
      const calculations = Array.from({ length: 2 }, (_, i) => {
        net.mockResolvedValueOnce(Response.json({ output: [{ type: 'code_interpreter_call', status: 'completed',
          outputs: [{ type: 'logs', logs: 'PRIVATE_LOG' }] }] }));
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
            yield completed(author ? [...searches, ...calculations] : [call('documents.list', 'inspect', {})]);
            return;
          }
        }
        // Missing authored HANDOFF and verdict deliberately force the normal PARTIAL retry.
        yield completed([]);
      });
      await backend.runLiveProjectPipeline(projectId);
      expect(net).toHaveBeenCalledTimes(6);
      expect(summaries).toHaveLength(2);
      expect(summaries[0]).not.toMatch(/PRIVATE_|WS-[a-f0-9]{16}|RESEARCH_TOOL_EVIDENCE/);
      const restored = evidenceRow(authors[1]!)!;
      expect(restored).toContain('"attempt":1,"web_search":{"completed":4,"failed":0},"code_interpreter":{"completed":2,"failed":0}');
      expect(restored.match(/"sourcePositions":\[1,2\]/g)).toHaveLength(4);
      const ids = restored.match(/WS-[a-f0-9]{16}/g);
      expect(ids).toHaveLength(4);
      expect(JSON.stringify(authors[1]!.input)).not.toContain('PRIVATE_');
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
