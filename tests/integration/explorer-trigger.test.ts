import type { ChecklistRecord, MilestoneRecord } from '@agent-idea/contracts';
import { describe, expect, it } from 'vitest';
import { automaticBrief } from '../../apps/backend/src/explorer-trigger.js';

const prior: ChecklistRecord = {
  id: 'one', generation: 1, state: 'VERIFY', reasonId: 'first', activity: 'INVESTIGATE',
  subject: 'Inspect the evidence behind the output in report-2-ko.md',
};
const target: ChecklistRecord = { ...prior, id: 'two', state: 'NEW', reasonId: 'second',
  subject: 'Inspect the evidence behind the output in report-3-ko.md' };
const blocked: MilestoneRecord = {
  id: 'blocked', revision: 1, state: 'BLOCKED', ownerCoordinatorId: 'planner', ownershipEpoch: 1,
  workGroupId: 'scope', dependencyIds: [], targetChecklistGenerations: { one: 1 },
  reviewVerdict: 'PARTIAL', liveAttemptCount: 2, reviewSummary: 'Original chronology remains incomplete.',
};
function examine(m: Partial<MilestoneRecord> = {}, overrides: Partial<ChecklistRecord> = {}) {
  return automaticBrief([target], { checklists: { one: { ...prior, ...overrides }, two: target },
    milestones: { blocked: { ...blocked, ...m } } }, [], () => true);
}

describe('Quick Explorer automatic admission', () => {
  it('matches only a scoped corrective failure and strips prior content', () => {
    expect(examine()).toMatchObject({ trigger: 'review', focus: 'measurement' });
    const failure = examine({ state: 'FAILED', reviewVerdict: 'FAIL', reviewSummary: 'Private calculation diverges twice.' });
    expect(failure).toMatchObject({ trigger: 'failure', focus: 'framing' });
    expect(JSON.stringify(failure)).not.toContain('Private calculation');
    expect(examine({ reviewSummary: '여전히 수치 불일치가 있습니다.' })).toMatchObject({ trigger: 'review' });
  });

  it('keeps ordinary retries, temporary outages and missing access out of automatic dispatch', () => {
    for (const nearMiss of [
      { liveAttemptCount: 1 }, { state: 'SUCCEEDED' }, { state: 'SUPERSEDED' }, { reviewVerdict: 'PASS' },
      { reviewSummary: 'Unverified. Runtime was not available.' },
      { reviewSummary: 'Evidence missing due to timeout. Traceability unresolved.' },
      { reviewSummary: 'Credentials unavailable.', reviewVerdict: 'FAIL' },
    ] satisfies Partial<MilestoneRecord>[]) expect(examine(nearMiss)).toBeUndefined();
    expect(examine({}, { state: 'CANCELLED' })).toBeUndefined();
    expect(examine({}, { generation: 2 })).toBeUndefined();
    expect(examine({}, { activity: 'IMPLEMENT' })).toBeUndefined();
    expect(examine({}, { subject: 'Inspect the evidence behind a different physical scenario' })).toBeUndefined();
  });

  it('never reopens an old failure behind a newer resolution, scope fence or attachment', () => {
    const state = { checklists: { one: prior, two: target }, milestones: { blocked } };
    const resolved: ChecklistRecord = { ...prior, id: 'resolved', state: 'DONE' };
    expect(automaticBrief([target], { ...state, checklists: { one: prior, resolved, two: target } }, [], () => true))
      .toBeUndefined();
    for (const fence of ['one', 'two', 'scope', 'planner', 'blocked']) {
      expect(automaticBrief([target], state, [], id => id !== fence)).toBeUndefined();
    }
    const messages = [prior, target].map(c => ({ id: c.reasonId, role: 'user', text: c.subject, attachments: [{}] }));
    expect(automaticBrief([target], state, messages, () => true)).toBeUndefined();
  });

  it('allows a changed user request to explicitly revisit the failed checklist', () => {
    const id = 'chk-500-1';
    const state = {
      checklists: { [id]: { ...prior, id }, two: target },
      milestones: { blocked: { ...blocked, targetChecklistGenerations: { [id]: 1 } } },
    };
    const check = (text: string, role = 'user') => automaticBrief([target], state,
      [{ id: 'second', role, text }], () => true);
    expect(check('Revisit checklist chk-500-1 from another angle.')).toMatchObject({ trigger: 'review' });
    expect(check('chk-500-1을 재검토해 줘.')).toMatchObject({ trigger: 'review' });
    expect(check('Do not revisit chk-500-1.')).toBeUndefined();
    expect(check('Revisit chk-500-11.')).toBeUndefined();
    expect(check('Compare the metadata of chk-500-1.')).toBeUndefined();
    expect(check('Revisit chk-500-1.', 'assistant')).toBeUndefined();
  });
});
