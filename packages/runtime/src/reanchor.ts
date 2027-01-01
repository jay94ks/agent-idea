import type { ExecutionAttempt } from '@agent-idea/contracts';

export interface ReanchorProposal {
  oldAttemptId: string;
  newAttemptId: string;
  milestoneId: string;
  oldVector: Record<string, number>;
  newVector: Record<string, number>;
  contractRevision: string;
  criteriaRevision: string;
  inputFingerprint: string;
  oldContractRevision: string;
  oldCriteriaRevision: string;
  oldInputFingerprint: string;
  checkpointRef?: string;
  compatibilityConfirmedByReviewer: boolean;
}

export interface ReanchorResult {
  carriedForward: boolean;
  newAttempt?: ExecutionAttempt;
  reason?: string;
}

export function evaluateReanchor(
  oldAttempt: ExecutionAttempt,
  proposal: ReanchorProposal,
  currentOwnershipEpoch: number,
): ReanchorResult {
  if (!proposal.compatibilityConfirmedByReviewer) {
    return { carriedForward: false, reason: 'REVIEWER_COMPATIBILITY_NOT_CONFIRMED' };
  }
  if (proposal.contractRevision !== proposal.oldContractRevision) {
    return { carriedForward: false, reason: 'CONTRACT_REVISION_CHANGED_REQUIRES_REWORK' };
  }
  if (proposal.criteriaRevision !== proposal.oldCriteriaRevision) {
    return { carriedForward: false, reason: 'CRITERIA_REVISION_CHANGED_REQUIRES_REWORK' };
  }
  if (proposal.inputFingerprint !== proposal.oldInputFingerprint) {
    return { carriedForward: false, reason: 'INPUT_FINGERPRINT_CHANGED_REQUIRES_REWORK' };
  }

  // Issue fresh executionEpoch & targetVector; never mutate old attempt token (INV-02)
  const newAttempt: ExecutionAttempt = {
    attemptId: proposal.newAttemptId,
    milestoneId: oldAttempt.milestoneId,
    milestoneRevision: oldAttempt.milestoneRevision + 1,
    sessionId: oldAttempt.sessionId,
    executionEpoch: oldAttempt.executionEpoch + 1,
    ownershipEpoch: currentOwnershipEpoch,
    targetVector: { ...proposal.newVector },
    leaseExpiresAt: oldAttempt.leaseExpiresAt,
    status: 'ACTIVE',
  };

  return { carriedForward: true, newAttempt };
}
