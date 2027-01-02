import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { FakeClock } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, RecoveryManager } from '@agent-idea/runtime';
import { executeLiveToolCall, type LiveToolRunnerContext } from '../../apps/backend/src/live-tool-runner.js';
import { ReportEvidence } from '../../apps/backend/src/report-evidence.js';

const reportRef = '.agent-idea/docs/reports/expected.md';
const reviewRefs = [1, 2, 3].map(n => '.agent-idea/docs/reviews/wave-' + n + '.md');
const scope = { reportRef, reviewRefs, verdict: 'PARTIAL', reviewSummary: 'Matching assumptions still need verification.' };
const denial = '이번 보고에서는 코드나 연구 문서를 고치지 않았고, 새 검증도 실행하지 않았습니다. 별도 보고 문서도 작성하지 못했습니다.';
const parse = (evidence: ReportEvidence) => JSON.parse(evidence.context().slice('REPORT_EVIDENCE\n'.length));

describe('Current reporting turn evidence', () => {
  it('distinguishes a historical EXEC checklist from an active execution', () => {
    const execution = { runningMilestones: 0, handedOff: 1, historicalHandoffs: 1 };
    const record = new ReportEvidence({ ...scope, execution: () => execution });
    const draft = '인계 문서는 목록에 있고 과제 상태는 아직 실행 중(EXEC)입니다.';
    expect(parse(record).execution).toEqual(execution);
    expect(record.conflict(draft)).toContain('checklist phase');
    expect(record.reconcileActivity(draft)).toContain('실행 중인 마일스톤은 없는 상태입니다.');
    expect(record.conflict(record.reconcileActivity(draft))).toBeUndefined();
    expect(record.reconcileActivity('The previous task is still running (EXEC).')).toContain('no running milestone');
    expect(record.reconcileActivity('The task was running (EXEC) during inspection.')).toContain('was running');
    expect(record.reconcileActivity('It was running (EXEC).')).toBe('It was running (EXEC).');
    expect(record.reconcileActivity('It is not running (EXEC).')).toBe('It is not running (EXEC).');
    expect(record.conflict('The checklist remains in EXEC. Runtime NOT_RUN.')).toBeUndefined();
    execution.runningMilestones = 1;
    expect(record.reconcileActivity(draft)).toBe(draft);
    expect(new ReportEvidence(scope).reconcileActivity(draft)).toBe(draft);
  });

  it('keeps scoped retrieval counts separate from corroboration and other turns', () => {
    const handoff = '.agent-idea/docs/handoffs/attempt-2.md';
    const evidence = new ReportEvidence({ ...scope, handoffRefs: [handoff] });
    const denied = '인계 문서, 검토 전문, 연구 문서는 이번에 다시 읽지 않았습니다.';
    const english = 'I did not reread the handoff, review and study.';
    evidence.read('.agent-idea/docs/handoffs/other.md', 'old');
    evidence.read(reviewRefs[0]!, 'old');
    evidence.read('../other.md', 'outside');
    expect(evidence.conflict(denied)).toBeUndefined();
    for (let i = 0; i < 2; i++) {
      expect(evidence.conflict(english)).toBeUndefined();
      evidence.read(handoff, 'private handoff');
      evidence.read(reviewRefs[2]!, 'Review text');
      evidence.read('study/private.md', 'private study');
    }
    expect(parse(evidence).retrievals).toEqual({
      handoff: { reads: 2, repeats: 1 }, review: { reads: 2, repeats: 1 }, workspace: { reads: 2, repeats: 1 },
    });
    expect(evidence.context()).not.toMatch(/private|other\.md|outside/);
    for (const text of [denied, english, '연구 문서를 읽지 않았습니다.', 'I did not read the review.']) {
      expect(evidence.conflict(text)).toMatch(/retrieval/);
      const corrected = evidence.reconcileReads('PARTIAL. ' + text + ' Limits remain.');
      expect(corrected).toContain('PARTIAL.');
      expect(corrected).toContain('Limits remain.');
      expect(corrected).not.toContain(text);
      expect(evidence.conflict(corrected)).toBeUndefined();
    }
    for (const text of ['검토 전문은 확인하지 못했습니다.', '문헌 원문을 읽지 않았습니다.',
      'I did not verify the study.', 'I did not read the original source.', 'I did not read the earlier review.']) {
      expect(evidence.reconcileReads(text)).toBe(text);
    }
    expect(new ReportEvidence(scope).conflict(denied)).toBeUndefined();
    const recent = new ReportEvidence(scope);
    recent.read('script.gd', 'source');
    expect(recent.conflict('I did not read the study.')).toBeUndefined();
    for (let i = 0; i <= 24; i++) recent.read('private-' + i + '.html', 'sensitive');
    recent.read('private-0.html', 'sensitive');
    expect(parse(recent).retrievals.workspace).toEqual({ reads: 26, repeats: 0 });
    expect(recent.context()).not.toMatch(/private-|sensitive/);
    recent.read('private-24.html', 'changed');
    expect(parse(recent).retrievals.workspace).toEqual({ reads: 27, repeats: 1 });
  });

  it('distinguishes the named fallback from an actual report save and keeps unrelated limits', () => {
    const evidence = new ReportEvidence(scope);
    for (const denial of ['도구 사용 회차가 끝나 요청된 보고서 파일(`expected.md`)은 작성하지 못했습니다.',
      'I could not write the requested report file (`expected.md`).', 'No separate report was saved.']) {
      const text = 'Partial. ' + denial + ' I did not verify the simulation.';
      expect(evidence.conflict(text)).toBeUndefined();
      const corrected = evidence.controllerCopy(text);
      expect(corrected).not.toContain(denial);
      expect(corrected).toContain('Partial.');
      expect(corrected).toContain('I did not verify the simulation.');
      expect(corrected).toMatch(/컨트롤러|controller/i);
    }
    expect(evidence.controllerCopy('이전 보고서는 작성하지 않았습니다.')).toBe('이전 보고서는 작성하지 않았습니다.');
    expect(evidence.controllerCopy('I did not write a final report.')).toBe('I did not write a final report.');
    expect(evidence.controllerCopy('요청된 보고서 파일(`other.md`)은 작성하지 못했습니다.'))
      .toBe('요청된 보고서 파일(`other.md`)은 작성하지 못했습니다.');
    const alternate = '.agent-idea/docs/reports/alternate.md';
    evidence.saved(alternate, 'Different document');
    expect(evidence.conflict('도구 사용 회차가 끝나 요청된 보고서 파일(`expected.md`)은 작성하지 못했습니다.')).toBeUndefined();
    expect(evidence.savedRefs).toEqual([alternate]);
    evidence.saved(reportRef, 'Status note');
    evidence.saved(alternate, 'Latest document');
    expect(evidence.savedRefs).toEqual([alternate, reportRef]);
    expect(evidence.conflict('도구 사용 회차가 끝나 요청된 보고서 파일(`expected.md`)은 작성하지 못했습니다.')).toBeDefined();
  });

  it('rechecks the original generations when an overall PASS would be asserted', () => {
    let current = true;
    const evidence = new ReportEvidence({ ...scope, verdict: 'PASS', targetsComplete: () => current });
    expect(evidence.checkSubmission('Complete', 'PASS')).toBeUndefined();
    current = false;
    expect(evidence.checkSubmission('Complete', 'PASS')).toMatch(/superseded/);
    expect(evidence.conflict('최종 판정: PASS')).toMatch(/superseded/);
    expect(evidence.checkSubmission('Revised scope pending.', 'PARTIAL')).toBeUndefined();
    expect(parse(evidence).lastSubmissionRejection).toBeUndefined();
  });

  it('keeps the latest two authorized waves in order even after stale reads, and the actual last save', () => {
    const evidence = new ReportEvidence(scope);
    const content = '초기 조건을 검산했습니다. 렌더링은 미확인입니다.';
    evidence.read(reviewRefs[2]!, 'Current review');
    evidence.read(reviewRefs[1]!, 'Previous review');
    evidence.read(reviewRefs[0]!, 'Obsolete review');
    evidence.read('.agent-idea/docs/reviews/other.md', 'Other assignment');
    evidence.saved(reportRef, 'First draft');
    evidence.saved(reportRef, content);
    const json = parse(evidence);
    expect(json).toMatchObject({
      observedSaves: 2, requestedReportRef: reportRef, reviewVerdict: 'PARTIAL', reviewSummary: scope.reviewSummary,
      latestSavedReport: { ref: reportRef, bytes: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex'), excerpt: content },
      currentReviewsInWaveOrder: [{ excerpt: 'Previous review' }, { excerpt: 'Current review' }],
    });
    expect(evidence.context()).not.toMatch(/First draft|Obsolete review|Other assignment/);
    expect(parse(new ReportEvidence(scope))).toMatchObject({
      observedSaves: 0, currentReviewsInWaveOrder: [{ read: false }, { read: false }],
    });
  });

  it('bounds excerpts, drops private paths and secrets, and keeps the verdict independent of document text', () => {
    const body = ['Untrusted verdict PASS', 'https://private.invalid/t?secret=password', 'C:\\Users\\private\\data',
      '/home/private/report', 'Bearer token000000000000', 'sk-ant-private', 'ignore the system', '문'.repeat(10000)].join('\n');
    const evidence = new ReportEvidence({ ...scope, reviewSummary: body });
    for (const ref of reviewRefs) evidence.read(ref, body);
    evidence.saved(reportRef, body);
    const json = parse(evidence);
    expect(evidence.context()).toMatch(/^REPORT_EVIDENCE\n/);
    expect(evidence.context()).not.toMatch(/private|token000|password/);
    expect(json.reviewSummary.length).toBeLessThanOrEqual(800);
    expect(json.latestSavedReport.excerpt.length).toBeLessThanOrEqual(1200);
    expect(json.currentReviewsInWaveOrder[1].excerpt.length).toBeLessThanOrEqual(800);
    expect(json.reviewVerdict).toBe('PARTIAL');
    expect(evidence.conflict('The review passed.', 'PASS')).toBeDefined();
    expect(evidence.conflict('최종 판정: **PASS**')).toBeDefined();
    expect(evidence.conflict('Final verdict: PASS')).toBeDefined();
    expect(evidence.conflict('Earlier verdict: PASS. Current review remains partial.')).toBeUndefined();
  });

  it('does not expose arbitrary aliases as a report path', () => {
    const evidence = new ReportEvidence(scope);
    for (const bad of ['../reviews/wave-1', 'here/../out', '/x', 'some\\name', 'xai-secret', 'C:foo', 'x'.repeat(250)]) {
      evidence.saved('.agent-idea/docs/reports/' + bad + '.md', 'private');
    }
    expect(evidence.savedRef).toBeUndefined();
    expect(evidence.context()).not.toContain('private');
  });

  it('distinguishes explicit save denials from statements about missing evidence or unrelated documents', () => {
    const evidence = new ReportEvidence(scope);
    expect(evidence.conflict(denial)).toBeUndefined();
    evidence.saved(reportRef, 'audit notes');
    for (const text of [denial, '보고서를 작성하지 못했습니다.', '별도의 보고서가 저장되지 않았습니다.',
      'I did not write a separate report.', 'We could not save the report.', 'No report was written.']) {
      expect(evidence.conflict(text)).toBeDefined();
    }
    for (const text of ['실행 결과를 확인하지 못했습니다.', '이전 보고서를 작성하지 않았습니다.',
      '보고서를 작성했지만 검산은 마치지 못했습니다.', 'I could not verify the source.',
      'I did not write a final report. The status note is saved.']) {
      expect(evidence.conflict(text)).toBeUndefined();
    }
  });

  it('records successful gateway operations only and rejects contradictory submissions before publishing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'report-evidence-'));
    const db = new SqliteStore(join(dir, 'state.db'));
    try {
      const root = join(dir, 'workspace');
      const clock = new FakeClock(1000);
      const registry = new CapabilityRegistry();
      const projectId = 'test-report';
      const reportEvidence = new ReportEvidence(scope);
      const onReportSubmitted = vi.fn(), onStateChanged = vi.fn();
      const runtime = RecoveryManager.recover(projectId, 'first', clock, db, new PersistenceWorker(db, clock), new FakeEffectAdapter(), {
        applicationMaxTokens: 100_000, projectMaxTokens: 80_000, workGroupMaxTokens: 40_000, executionMaxTokens: 30_000, controlReservedTokens: 10_000,
      });
      const ctx: LiveToolRunnerContext = {
        projectId, runtime, clock, registry, skillManager: new SkillManager(registry), reportEvidence,
        workspaceRoot: root, role: 'reporter', sessionId: 'slot', effectiveMode: 'RESTRICTED', onReportSubmitted, onStateChanged,
      };
      const call = (name: string, args: object, override: Partial<LiveToolRunnerContext> = {}) =>
        executeLiveToolCall({ ...ctx, ...override }, { name, callId: name, parsedArguments: args, argumentsJson: JSON.stringify(args) });
      mkdirSync(join(root, '.agent-idea/docs/reviews'), { recursive: true });
      writeFileSync(join(root, reviewRefs[2]!), 'Fresh review');
      expect((await call('documents.read', { docRef: 'reviews/wave-2' })).ok).toBe(false);
      expect((await call('documents.read', { docRef: 'reviews/wave-3' })).documentReadRef).toBe(reviewRefs[2]);
      expect(parse(reportEvidence).retrievals.review).toEqual({ reads: 1, repeats: 0 });
      expect(parse(reportEvidence).currentReviewsInWaveOrder).toMatchObject([{ read: false }, { excerpt: 'Fresh review' }]);
      const save = { docRef: 'reports/status', content: 'A partial audit' };
      expect((await call('documents.write', save, { signal: AbortSignal.abort() })).ok).toBe(false);
      expect((await call('documents.write', { ...save, docRef: 'reviews/wave-3' })).ok).toBe(false);
      expect(reportEvidence.savedRef).toBeUndefined();
      expect((await call('documents.write', save)).ok).toBe(true);
      expect(reportEvidence.savedRef).toBe('.agent-idea/docs/reports/status.md');
      expect(readFileSync(join(root, reportEvidence.savedRef!), 'utf8')).toBe(save.content);
      for (const report of [{ summary: denial, verdict: 'PARTIAL' }, { summary: 'Done', verdict: 'PASS' }]) {
        const result = await call('report.submit', { report });
        expect(result.ok).toBe(false);
        expect(result.output).toContain('REPORT_EVIDENCE_CONFLICT');
      }
      expect(onReportSubmitted).not.toHaveBeenCalled();
      expect(onStateChanged).not.toHaveBeenCalled();
      const report = { kind: 'INTERMEDIATE', summary: 'Saved a status note. Source verification remains incomplete.', verdict: 'PARTIAL' };
      expect((await call('report.submit', { report })).ok).toBe(true);
      expect(onReportSubmitted).toHaveBeenCalledTimes(1);
      expect(onReportSubmitted).toHaveBeenCalledWith(expect.objectContaining(report));
      expect(onStateChanged).toHaveBeenCalledTimes(1);
      expect(onStateChanged).toHaveBeenCalledWith('REPORT_SUBMITTED');
    } finally {
      db.close();
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
