import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIResponsesProvider, type ModelTurnRequest, type ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { ToolGateway } from '@agent-idea/workspace';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

const projectId = 'audit-reconciliation';
const savedRef = '.agent-idea/docs/reports/study-status.md';
const note = 'The 4D result was reproduced. The current review still lacks a primary reference.';
const denial = '이번 보고에서는 새 검증도 실행하지 않았습니다. 별도 보고 문서도 작성하지 못했습니다.';
const summary = '별도 보고서에 검산 결과와 미확인 문헌을 기록했습니다.';
const call = (name: string, callId: string, args: object): ToolCallItem =>
  ({ name, callId, parsedArguments: args, argumentsJson: JSON.stringify(args) });
const complete = (toolCalls: ToolCallItem[], outputText = '') =>
  ({ type: 'completed' as const, responseId: 'fixture', toolCalls, outputText });
const force = { type: 'usage' as const, inputTokens: 1_000_000, cachedTokens: 0, outputTokens: 2 };
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.restoreAllMocks();
});

async function setup() {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No network in this test'));
  const dir = mkdtempSync(join(tmpdir(), 'audit-reconcile-'));
  const targetDir = mkdtempSync(join(tmpdir(), 'audit-source-'));
  const handler = new BackendIpcHandler(dir);
  const backend = handler as unknown as {
    credentials: { openai: string | null };
    runtimes: Map<string, { runtime: ProjectRuntime }>;
    runLiveProjectPipeline(id: string): Promise<void>;
    runLiveRoleSession(p: object): Promise<{ reviewVerdict?: { verdict: string }; steps: { status: string }[] }>;
  };
  cleanup.push(() => {
    backend.credentials.openai = null;
    handler.shutdown();
    for (const path of [dir, targetDir]) rmSync(path, { recursive: true, force: true });
  });
  const res = await handler.handle({ type: 'PROJECT_OPEN_FOLDER', id: 'open', projectId, name: projectId, targetDir });
  expect(res.ok).toBe(true);
  const root = (res.data as { project: { source: { managedWorkspaceRef: string } } }).project.source.managedWorkspaceRef;
  backend.credentials.openai = 'offline-fixture';
  return { handler, backend, root, runtime: backend.runtimes.get(projectId)!.runtime };
}

describe('Reconcile the live audit across automatic compaction (D-4.67)', () => {
  it('restores the independent calculation only to its reviewer for the current turn', async () => {
    const { backend } = await setup();
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({ output: [{
      type: 'code_interpreter_call', status: 'completed', outputs: [{ type: 'logs', logs: 'Independent check 65.676189' }],
    }] }));
    const turns: ModelTurnRequest[] = [];
    const compactor: string[] = [];
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      if (request.instructions.includes('context compactor')) {
        compactor.push(JSON.stringify(request.input));
        yield complete([], '{"lastCompletedAction":"Nothing checked"}');
        return;
      }
      turns.push(structuredClone(request));
      if (turns.length === 1) {
        yield force;
        yield complete([call('builtin.code_interpreter', 'calc', { code: 'print(65.676189)' })]);
      } else yield complete([call('review.submit_verdict', 'verdict', { verdict: 'PARTIAL', summary: 'Missing source' })]);
    });
    const turn = { projectId, sessionId: 'review', role: 'reviewer', latestTurn: 'Check independently.', maxRounds: 3 };
    await backend.runLiveRoleSession(turn);
    await backend.runLiveRoleSession(turn);
    expect(turns).toHaveLength(3);
    expect(compactor).toHaveLength(1);
    expect(compactor[0]).not.toContain('65.676189');
    expect(JSON.stringify(turns[1]!.input)).toContain('Independent check 65.676189');
    expect(JSON.stringify(turns[2]!.input)).not.toContain('65.676189');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('closes review on the first valid verdict without a summarizer or another provider round', async () => {
    const { backend } = await setup();
    const rounds = vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* () {
      yield force;
      yield complete([
        call('review.submit_verdict', 'bad', { verdict: 'INVALID' }),
        call('review.submit_verdict', 'first', { verdict: 'PARTIAL', summary: 'Source missing' }),
        call('review.submit_verdict', 'late', { verdict: 'PASS' }),
        call('documents.list', 'extra', {}),
      ]);
    });
    const result = await backend.runLiveRoleSession({
      projectId, sessionId: 'review-only', role: 'reviewer', latestTurn: 'Review the evidence.', maxRounds: 3,
    });
    expect(result.reviewVerdict?.verdict).toBe('PARTIAL');
    expect(result.steps.map(s => s.status)).toEqual(['failed', 'done', 'failed', 'failed']);
    expect(rounds).toHaveBeenCalledTimes(1);
  });

  async function seedInvestigation(runtime: ProjectRuntime) {
    await runtime.commitDurableMutation('seed', 'q', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: { id: 'q', subject: 'Review a result', reasonId: 'source', generation: 2, state: 'NEW',
        activity: 'INVESTIGATE', requiresSourceChange: false },
    });
    await runtime.commitDurableMutation('plan', 'm', 'MILESTONE_UPSERTED', 'controller', {
      milestone: { id: 'm', state: 'PLANNED', revision: 1, ownerCoordinatorId: 'coord-' + projectId,
        ownershipEpoch: 1, workGroupId: 'wg', dependencyIds: [], targetChecklistGenerations: { q: 2 } },
    });
  }

  it.each([false, true])('restores the save and review after two inaccurate summaries (pressure at acceptance %s)', async pressure => {
    const { backend, handler, runtime, root } = await setup();
    await seedInvestigation(runtime);
    const compactions: string[] = [];
    const reporter: ModelTurnRequest[] = [];
    let wave = 0;
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      const offered = (tool: string) => request.tools?.some(t => t.name === tool);
      if (request.instructions.includes('context compactor')) {
        compactions.push(JSON.stringify(request.input));
        yield complete([], JSON.stringify({
          lastCompletedAction: 'No separate report was written.', pendingNextSteps: ['No separate report was written.'],
          lessons: [{ kind: 'procedural', content: denial }],
        }));
      } else if (offered('review.submit_verdict') && !request.input.some(row => 'type' in row)) {
        yield complete([call('review.submit_verdict', 'v', { verdict: 'PARTIAL', summary: 'Missing reference ' + (++wave) })]);
      } else if (offered('report.submit')) {
        reporter.push(structuredClone(request));
        if (reporter.length === 1) {
          const ref = JSON.stringify(request.input).match(/\.agent-idea\/docs\/reviews\/wave-2-\d+\.md/)?.[0];
          expect(ref).toBeTruthy();
          yield force;
          yield complete([call('documents.read', 'read', { docRef: ref }),
            call('documents.write', 'save', { docRef: savedRef, content: note })]);
        } else if (reporter.length <= 3) {
          if (reporter.length === 2 || pressure) yield force;
          yield complete([call('report.submit', 'submit-' + reporter.length, { report: {
            kind: 'INTERMEDIATE', verdict: 'PARTIAL', checklistIds: ['q'], summary: reporter.length === 2 ? denial : summary,
          } })]);
        } else yield complete([], denial);
      } else yield complete([], 'fixture');
    });
    await backend.runLiveProjectPipeline(projectId);
    expect(wave).toBe(2);
    expect(compactions).toHaveLength(2);
    expect(compactions.join(' ')).not.toContain(note);
    expect(compactions.join(' ')).not.toContain(denial);
    for (const turn of reporter.slice(1, 3)) {
      const row = turn.input.find(x => 'role' in x && x.role === 'user' &&
        typeof x.content === 'string' && x.content.startsWith('REPORT_EVIDENCE\n'));
      expect(row).toBeDefined();
      const data = JSON.parse((row as { content: string }).content.split('\n')[1]!);
      expect(data).toMatchObject({ observedSaves: 1, latestSavedReport: { ref: savedRef, excerpt: note },
        reviewVerdict: 'PARTIAL', reviewSummary: 'Missing reference 2' });
      expect(data.currentReviewsInWaveOrder.at(-1).excerpt).toContain('Missing reference 2');
      expect(JSON.stringify(turn.input)).toContain('Reconcile the evidence for');
      expect(JSON.stringify(turn.input)).not.toContain('No separate report was written.');
      if (turn === reporter[2]) expect(data.lastSubmissionRejection).toContain('report document was saved');
    }
    expect(reporter).toHaveLength(pressure ? 3 : 4);
    const snapshot = await handler.handle({ type: 'STATUS_SNAPSHOT', projectId, id: 'snapshot' });
    const state = snapshot.data as { messages: { text: string; reportKind: string; artifactRefs: string[] }[] };
    const message = state.messages.at(-1)!;
    expect(message).toMatchObject({ reportKind: 'BLOCKED', text: summary });
    expect(message.artifactRefs).toContain(savedRef);
    expect(message.artifactRefs.filter(x => x.includes('/reports/'))).toEqual([savedRef]);
    expect(readFileSync(join(root, savedRef), 'utf8')).toBe(note);
    expect(runtime.getState().milestones.m?.state).toBe('BLOCKED');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it.each([false, true])('reconciles repeated reads and the actual outcome of the controller copy (write denied %s)', async deny => {
    const { backend, handler, runtime, root } = await setup();
    await seedInvestigation(runtime);
    writeFileSync(join(root, 'paper.md'), 'Disposable study');
    const write = ToolGateway.prototype.writeRuntimeDocument;
    if (deny) vi.spyOn(ToolGateway.prototype, 'writeRuntimeDocument').mockImplementation(function (this: ToolGateway, ctx, ref, body) {
      if (ctx.role === 'reporter') throw new Error('FENCE_DENIED');
      return write.call(this, ctx, ref, body);
    });
    const turns: ModelTurnRequest[] = [];
    let missing = '';
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      const offered = (tool: string) => request.tools?.some(t => t.name === tool);
      if (request.instructions.includes('context compactor')) {
        yield complete([], '{"lastCompletedAction":"I did not reread the study."}');
      } else if (offered('review.submit_verdict')) {
        yield complete([call('review.submit_verdict', 'v', { verdict: 'PARTIAL', summary: 'Missing source' })]);
      } else if (offered('report.submit')) {
        turns.push(structuredClone(request));
        yield force;
        if (turns.length < 3) {
          const docRef = JSON.stringify(request.input).match(/\.agent-idea\/docs\/reviews\/wave-2-\d+\.md/)?.[0];
          yield complete([call('documents.read', 'review', { docRef }), call('workspace.read', 'read', { path: 'paper.md' })]);
        } else {
          const name = JSON.stringify(request.input).match(/\.agent-idea\/docs\/reports\/(rep-[\w-]+\.md)/)?.[1];
          expect(name).toBeTruthy();
          missing = '도구 사용 회차가 끝나 요청된 보고서 파일(`' + name + '`)은 작성하지 못했습니다.';
          yield complete([call('report.submit', 'submit', { report: {
            kind: 'INTERMEDIATE', verdict: 'PARTIAL', checklistIds: ['q'],
            summary: 'PARTIAL. 검토 전문, 연구 문서는 이번에 다시 읽지 않았습니다. 원문 대조는 미완료입니다.\n- ' + missing,
          } })]);
        }
      } else yield complete([], 'fixture');
    });
    await backend.runLiveProjectPipeline(projectId);
    expect(turns).toHaveLength(3);
    const row = turns.at(-1)!.input.find(x => 'role' in x && x.role === 'user' &&
      typeof x.content === 'string' && x.content.startsWith('REPORT_EVIDENCE\n'));
    expect(JSON.parse((row as { content: string }).content.split('\n')[1]!)).toMatchObject({
      observedSaves: 0, retrievals: { review: { reads: 2, repeats: 1 }, workspace: { reads: 2, repeats: 1 } },
    });
    const snapshot = await handler.handle({ type: 'STATUS_SNAPSHOT', projectId, id: 'snapshot' });
    const state = snapshot.data as { messages: { text: string; reportKind: string; artifactRefs: string[] }[] };
    const message = state.messages.at(-1)!;
    expect(message.reportKind).toBe('BLOCKED');
    expect(message.text).toContain('PARTIAL.');
    expect(message.text).toContain('원문 대조는 미완료입니다.');
    expect(message.text).not.toMatch(/다시 읽지 않았습니다|보고서 미제출|Report not submitted/);
    const refs = message.artifactRefs.filter(x => x.includes('/reports/'));
    expect(refs).toHaveLength(deny ? 0 : 1);
    if (deny) {
      expect(message.text).toContain(missing);
      expect(message.text).not.toContain('컨트롤러');
    } else {
      expect(message.text).not.toContain(missing);
      expect(message.text).toContain('컨트롤러');
      const body = readFileSync(join(root, refs[0]!), 'utf8');
      expect(body).toContain('Controller copy');
      expect(body).toContain(message.text);
      expect(body).not.toContain('작성하지 못했습니다');
    }
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
