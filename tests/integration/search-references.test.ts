import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIResponsesProvider, type ModelTurnRequest } from '@agent-idea/model-openai';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { matchSearchReferences, ReviewSearchReferences } from '../../apps/backend/src/search-references.js';

const projectId = 'citation-fixture';
const id = 'WS-0123456789abcdef';
const first = 'https://example.org/abs/a(1)/part';
const fourth = 'https://example.org/text.pdf#page=196';
const hash = (url: string) => createHash('sha256').update(url).digest('hex');
const hashes = [first, 'https://example.org/unused', first.split('(')[0]!, fourth].map(hash);
const session = (owner = projectId, sourceSha256 = hashes) => ({
  projectId: owner, sessionId: 'archive', role: 'executor', archived: true, state: 'CLOSED',
  events: [{ kind: 'TOOL', title: 'Tool Call: builtin.web_search',
    detail: { ok: true, receipt: { id, sourceSha256 } } }],
});
const handoff = id + '\nposition 1: ' + first + '\nposition 4: ' + fourth;
const paper = '결론\n[강의노트](' + first + ')의 요약\n([원문](' + fourth + ')).';
const positions = (readIndex: number) => [
  { id, position: 1, readIndex, line: 2, column: 8 },
  { id, position: 4, readIndex, line: 3, column: 7 },
];

afterEach(() => { vi.restoreAllMocks(); });

describe('Exact source positions in a single review (D-4.67)', () => {
  it('scopes reader links in the second audit prose to the declared receipt and position', () => {
    const earlier = session(projectId, [hash(fourth)]);
    const oldId = 'WS-aaaaaaaaaaaaaaaa';
    earlier.events[0]!.detail.receipt.id = oldId;
    const inventory = '2. Search `' + oldId + '`. Exact associated positions: 1 `' + fourth + '`.\n';
    const selected = '4. Completed: `' + id + '`, positions 1–12. Reader citation is exactly position 1 `' +
      first + '`; reader arXiv link is position 4 `' + fourth + '`.';
    const match = (claims: string, study = paper) => {
      const refs = new ReviewSearchReferences(projectId);
      refs.observe(study, 1, 'report');
      refs.observe(inventory + claims, 2, 'handoff');
      expect(JSON.stringify(refs)).not.toContain('example.org');
      return refs.matches([earlier, session()]);
    };
    expect(match(selected)).toEqual(positions(1));
    expect(match(selected.replace('position 4', 'position 2'))).toEqual(positions(1).slice(0, 1));
    expect(match(selected + '\n' + oldId + ' Reader link is position 1 `' + fourth + '`.')).toEqual(positions(1).slice(0, 1));
    expect(match(id + ' 독자용 링크는 순번 4 `' + fourth + '`.')).toEqual(positions(1));
    expect(match(selected, paper + '\n' + oldId)).toEqual([{ ...positions(1)[1], id: oldId, position: 1 }]);
  });

  it('uses numbered citations instead of crediting an unused search that returned the same address', () => {
    const earlier = session(projectId, [hash(fourth)]);
    const oldId = 'WS-aaaaaaaaaaaaaaaa';
    earlier.events[0]!.detail.receipt.id = oldId;
    const match = (claims: string) => {
      const refs = new ReviewSearchReferences(projectId);
      refs.observe('Earlier search ' + oldId + ' unused.\n## Search ' + id + '\n' + claims, 1, 'handoff');
      refs.observe(paper, 2, 'report');
      return refs.matches([earlier, session()]);
    };
    const claims = '- position 1: ' + first + ' (paper)\n- position 4: ' + fourth;
    expect(match(claims)).toEqual(positions(2));
    expect(match(claims.replace('position 4', 'position 2'))).toEqual(positions(2).slice(0, 1));
    expect(match(claims + '\n- position 4: ' + first)).toEqual(positions(2).slice(0, 1));
    expect(match('- position 1: ' + fourth)).toEqual([]);
  });

  it('accepts Korean suffixes and balanced destinations without matching incomplete URLs', () => {
    expect(matchSearchReferences(paper + '\n' + id, [session()], 8)).toEqual(positions(8));
    for (const bad of [first, first.slice(0, first.indexOf(')') + 1), first + '-extra)', fourth, fourth + ' more)']) {
      expect(matchSearchReferences(id + ' [partial](' + bad, [session()], 8)).toEqual([]);
    }
    const partial = (id + ' ').padEnd(256 * 1024 - fourth.length - 4) + '[x](' + fourth + ')';
    expect(matchSearchReferences(partial, [session()], 8)).toEqual([]);
  });

  it('keeps only recent report fingerprints and rechecks the owning project and conflicting events', () => {
    const refs = new ReviewSearchReferences(projectId);
    refs.observe(handoff, 1, 'handoff');
    expect(refs.matches([session()])).toEqual([]);
    refs.observe(paper, 2, 'report');
    expect(refs.matches([session('foreign')])).toEqual([]);
    expect(refs.matches([session(), session()])).toEqual([]);
    expect(refs.matches([session(projectId, [...hashes, 'bad'])])).toEqual([]);
    expect(refs.matches([session(), session('foreign')])).toEqual(positions(2));
    expect(JSON.stringify(refs)).not.toMatch(/example\.org|요약|unused/);
    const other = new ReviewSearchReferences(projectId);
    other.observe(paper, 3, 'report');
    expect(other.matches([session()])).toEqual([]);
    for (let i = 0; i < 24; i++) refs.observe('[link](https://example.org/other)', 3 + i, 'report');
    expect(refs.matches([session()])).toEqual([]);
    refs.observe(paper + '\nWS-aaaaaaaaaaaaaaaa', 27, 'report');
    expect(refs.matches([session()])).toEqual([]);
  });

  it.each(['paper-first', 'handoff-first', 'unassigned'] as const)(
    'joins authorized report and handoff reads across automatic compaction (%s)', async order => {
      const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
      const dir = mkdtempSync(join(tmpdir(), 'citation-'));
      const handler = new BackendIpcHandler(join(dir, 'state'));
      const backend = handler as unknown as {
        credentials: { openai: string | null };
        projectSessions: Map<string, object[]>;
        runLiveRoleSession(params: Record<string, unknown>): Promise<{ steps: { status: string }[] }>;
      };
      try {
        const targetDir = join(dir, 'source');
        mkdirSync(targetDir);
        const open = await handler.handle({ type: 'PROJECT_OPEN_FOLDER', id: 'open', projectId, name: projectId, targetDir });
        const root = (open.data as { project: { source: { managedWorkspaceRef: string } } }).project.source.managedWorkspaceRef;
        const docRef = '.agent-idea/docs/handoffs/current.md';
        mkdirSync(join(root, '.agent-idea/docs/handoffs'), { recursive: true });
        writeFileSync(join(root, docRef), handoff);
        writeFileSync(join(root, 'study.md'), paper);
        backend.projectSessions.set(projectId, [session()]);
        backend.credentials.openai = 'offline-fixture';
        const turns: ModelTurnRequest[] = [];
        const calls = [
          { name: 'workspace.read', parsedArguments: { path: 'study.md' } },
          { name: 'documents.read', parsedArguments: { docRef } },
        ];
        if (order === 'handoff-first') calls.reverse();
        let compactions = 0;
        vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
          if (request.instructions.includes('context compactor')) {
            compactions++;
            yield { type: 'completed', responseId: 'summary', toolCalls: [], outputText: '{"lastCompletedAction":"No sources."}' };
            return;
          }
          const call = calls[turns.length];
          turns.push(structuredClone(request));
          if (call) yield { type: 'usage', inputTokens: 1_000_000, cachedTokens: 0, outputTokens: 1 };
          yield { type: 'completed', responseId: 'review', outputText: '', toolCalls: call ? [
            { ...call, callId: call.name, argumentsJson: JSON.stringify(call.parsedArguments) },
          ] : [] };
        });
        const result = await backend.runLiveRoleSession({
          projectId, sessionId: 'reviewer', role: 'reviewer', latestTurn: 'Inspect the report.', maxRounds: 4,
          reviewHandoffRefs: [order === 'unassigned' ? '.agent-idea/docs/handoffs/other.md' : docRef],
        });
        expect(result.steps.map(x => x.status)).toEqual(['done', 'done']);
        expect(compactions).toBe(2);
        const messages = turns[2]!.input.flatMap(row => 'role' in row && row.role === 'developer' &&
          typeof row.content === 'string' && row.content.startsWith('SEARCH_REFERENCE_MATCHES\n') ? [row.content] : []);
        if (order === 'unassigned') expect(messages).toEqual([]);
        else {
          expect(messages).toHaveLength(1);
          expect(JSON.parse(messages[0]!.split('\n')[1]!).matches).toEqual(positions(order === 'paper-first' ? 1 : 2));
          expect(messages[0]).not.toMatch(/example\.org|[a-f0-9]{64}/);
        }
        expect(net).not.toHaveBeenCalled();
      } finally {
        backend.credentials.openai = null;
        handler.shutdown();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
