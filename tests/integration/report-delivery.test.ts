import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIResponsesProvider, type ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

const projectId = 'report-delivery';
const preamble = "I'll start by locating the checklist, the earlier reports, and the slicer source so I can reconcile the conflicting verdicts.";
const summary = '메시 연결 및 실행 검증 두 단계가 모두 통과했습니다.';
const finalAnswer = '두 단계가 통과했습니다. 검증 결과와 확인 범위를 보고서에 기록했습니다.';
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.restoreAllMocks();
});

const call = (name: string, id: number, args: object): ToolCallItem => ({
  name, callId: 'tool-' + id, parsedArguments: args, argumentsJson: JSON.stringify(args),
});

describe('Deliver the accepted reporter summary (D-4.22e)', () => {
  it.each(['exhausted', 'final-answer', 'empty', 'model-error', 'duplicate', 'missing'])('publishes the correct STATUS_SNAPSHOT after submission (%s)', async mode => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
    const dir = mkdtempSync(join(tmpdir(), 'report-delivery-'));
    const targetDir = mkdtempSync(join(tmpdir(), 'report-source-'));
    const handler = new BackendIpcHandler(dir);
    const backend = handler as unknown as {
      credentials: { openai: string | null };
      runtimes: Map<string, { runtime: ProjectRuntime }>;
      runLiveProjectPipeline(id: string): Promise<void>;
    };
    cleanup.push(() => {
      backend.credentials.openai = null;
      handler.shutdown();
      for (const path of [dir, targetDir]) rmSync(path, { force: true, recursive: true });
    });
    const open = await handler.handle({ id: 'open', type: 'PROJECT_OPEN_FOLDER', projectId, name: projectId, targetDir });
    expect(open.ok).toBe(true);
    const root = (open.data as { project: { source: { managedWorkspaceRef: string } } }).project.source.managedWorkspaceRef;
    const runtime = backend.runtimes.get(projectId)!.runtime;
    await runtime.commitDurableMutation('seed', 'c', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: { id: 'c', subject: 'Verify integration', state: 'NEW', reasonId: 'source', generation: 5 },
    });
    for (const id of ['integration', 'smoke']) {
      await runtime.commitDurableMutation('seed-' + id, id, 'MILESTONE_UPSERTED', 'controller', {
        milestone: { id, state: 'PLANNED', revision: 1, ownerCoordinatorId: 'coord-' + projectId, ownershipEpoch: 1,
          workGroupId: 'wg', targetChecklistGenerations: { c: 5 }, dependencyIds: id === 'smoke' ? ['integration'] : [] },
      });
    }
    let reporterTurns = 0;
    const submitAt = mode === 'exhausted' ? 8 : 2;
    vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
      const offers = (name: string) => request.tools?.some(t => t.name === name);
      const toolCalls: ToolCallItem[] = [];
      let outputText = 'fixture';
      if (offers('review.submit_verdict') && !request.input.some(row => 'type' in row)) {
        toolCalls.push(call('review.submit_verdict', 1, { verdict: { verdict: 'PASS', summary: 'reviewed' } }));
      } else if (offers('report.submit')) {
        reporterTurns++;
        outputText = reporterTurns === 1 ? preamble : '';
        if (mode === 'missing') outputText = 'Unsubmitted draft';
        else if (reporterTurns < submitAt) toolCalls.push(call('documents.list', reporterTurns, {}));
        else if (reporterTurns === submitAt) {
          toolCalls.push(call('report.submit', reporterTurns, {
            report: { kind: 'FINAL', verdict: 'PASS', checklistIds: ['c'], summary },
          }));
          if (mode === 'exhausted') expect(request.tools?.map(t => t.name)).toEqual(['report.submit']);
          if (mode === 'duplicate') {
            toolCalls.push(call('report.submit', 40, { report: { kind: 'INTERMEDIATE', summary: 'replacement' } }));
            toolCalls.push(call('documents.write', 41, { docRef: 'late.md', content: 'late' }));
          }
        } else if (mode === 'duplicate') {
          expect(request.toolChoiceNone).toBe(true);
          expect(request.input.filter(row => 'output' in row && String(row.output).includes('REPORT_ALREADY_SUBMITTED'))).toHaveLength(2);
          toolCalls.push(call('report.submit', 42, { report: { kind: 'INTERMEDIATE', summary: 'retry' } }));
          outputText = 'ignore after acceptance';
        } else if (mode === 'model-error') {
          yield { type: 'error' as const, code: 'MOCK_FAILURE', message: 'after submission', retryable: false };
          return;
        } else if (mode === 'final-answer') outputText = finalAnswer;
      }
      yield { type: 'completed' as const, responseId: 'mock', outputText, toolCalls };
    });
    backend.credentials.openai = 'fixture-no-network';
    await backend.runLiveProjectPipeline(projectId);
    expect(reporterTurns).toBe(mode === 'missing' ? 1 : mode === 'exhausted' ? 8 : 3);
    const response = await handler.handle({ id: 'snapshot', type: 'STATUS_SNAPSHOT', projectId });
    const state = response.data as {
      messages: Array<{ role: string; text: string; reportKind: string; artifactRefs: string[] }>;
      sessions: Array<{ role: string; events: Array<{ title: string; summary: string }> }>;
    };
    const report = state.messages.at(-1)!;
    const expected = mode === 'final-answer' ? finalAnswer : summary;
    expect(runtime.getState().checklists.c?.state).toBe('DONE');
    for (const id of ['integration', 'smoke']) expect(runtime.getState().milestones[id]?.reviewVerdict).toBe('PASS');
    const reporter = state.sessions.find(s => s.role === 'reporter')!;
    if (mode === 'duplicate') {
      expect(existsSync(join(root, '.agent-idea/docs/late.md'))).toBe(false);
      expect(reporter.events.filter(e => e.summary.startsWith('Report already submitted'))).toHaveLength(2);
    }
    if (mode === 'missing') {
      expect(report.reportKind).toBe('REVIEW');
      expect(report.text).toMatch(/Report not submitted|보고서 미제출/);
      expect(report.text).toContain('Unsubmitted draft');
      expect(reporter.events.some(e => e.title === 'Report Not Submitted')).toBe(true);
      expect(reporter.events.some(e => e.title.includes('Report Published'))).toBe(false);
    } else expect(report).toMatchObject({ role: 'report', reportKind: 'FINAL', text: expected });
    const document = readFileSync(join(root, report.artifactRefs.find(ref => ref.includes('/reports/'))!), 'utf8');
    expect(document).toContain(mode === 'missing' ? report.text : expected);
    expect(document).not.toContain(preamble);
    if (mode === 'model-error') expect(state.sessions.find(s => s.role === 'reporter')?.events)
      .toContainEqual(expect.objectContaining({ title: 'Model Error', summary: 'MOCK_FAILURE: after submission' }));
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
