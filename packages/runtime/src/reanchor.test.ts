import { describe, expect, it } from 'vitest';
import type { ExecutionAttempt } from '@agent-idea/contracts';
import { evaluateReanchor } from './reanchor.js';

describe('M1C REANCHOR / Carry-Forward', () => {
  const oldAttempt: ExecutionAttempt = {
    attemptId: 'att-1',
    milestoneId: 'ms-shared',
    milestoneRevision: 1,
    sessionId: 'exec-1',
    executionEpoch: 1,
    ownershipEpoch: 1,
    targetVector: { 'chk-ui': 1, 'chk-api': 1 },
    leaseExpiresAt: 999999,
    status: 'FENCED',
  };

  it('carries forward compatible checkpoint with fresh executionEpoch when contract/criteria/inputs match', () => {
    const res = evaluateReanchor(
      oldAttempt,
      {
        oldAttemptId: 'att-1',
        newAttemptId: 'att-2',
        milestoneId: 'ms-shared',
        oldVector: { 'chk-ui': 1, 'chk-api': 1 },
        newVector: { 'chk-ui': 2, 'chk-api': 1 },
        contractRevision: 'c-v1',
        oldContractRevision: 'c-v1',
        criteriaRevision: 'cr-v1',
        oldCriteriaRevision: 'cr-v1',
        inputFingerprint: 'fp-1',
        oldInputFingerprint: 'fp-1',
        checkpointRef: 'ckpt-1',
        compatibilityConfirmedByReviewer: true,
      },
      1,
    );

    expect(res.carriedForward).toBe(true);
    expect(res.newAttempt?.executionEpoch).toBe(2);
    expect(res.newAttempt?.targetVector).toEqual({ 'chk-ui': 2, 'chk-api': 1 });
    expect(oldAttempt.executionEpoch).toBe(1); // Old token untouched
  });

  it('rejects carry-forward when contract revision changed', () => {
    const res = evaluateReanchor(
      oldAttempt,
      {
        oldAttemptId: 'att-1',
        newAttemptId: 'att-2',
        milestoneId: 'ms-shared',
        oldVector: { 'chk-ui': 1, 'chk-api': 1 },
        newVector: { 'chk-ui': 2, 'chk-api': 1 },
        contractRevision: 'c-v2',
        oldContractRevision: 'c-v1',
        criteriaRevision: 'cr-v1',
        oldCriteriaRevision: 'cr-v1',
        inputFingerprint: 'fp-1',
        oldInputFingerprint: 'fp-1',
        compatibilityConfirmedByReviewer: true,
      },
      1,
    );

    expect(res.carriedForward).toBe(false);
    expect(res.reason).toBe('CONTRACT_REVISION_CHANGED_REQUIRES_REWORK');
  });
});
