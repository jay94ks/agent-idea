import type { FenceVector } from '@agent-idea/contracts';

export interface CurrentAuthoritySnapshot {
  safetyEpoch: number;
  stoppedScopes: Set<string>;
  ownershipEpochs: Map<string, number>;
  checklistGenerations: Map<string, number>;
  activeExecutionEpochs: Map<string, number>;
  revokedSessions: Set<string>;
}

export interface FenceCheckResult {
  valid: boolean;
  reason?: string;
}

export function validateDispatchFences(
  fence: FenceVector,
  scopeId: string,
  executionId: string,
  sessionId: string,
  authority: CurrentAuthoritySnapshot,
): FenceCheckResult {
  if (authority.revokedSessions.has(sessionId)) {
    return { valid: false, reason: 'SESSION_REVOKED' };
  }

  if (fence.safetyEpoch !== authority.safetyEpoch) {
    return { valid: false, reason: 'SAFETY_EPOCH_STALE' };
  }

  if (authority.stoppedScopes.has('*') || authority.stoppedScopes.has(scopeId)) {
    return { valid: false, reason: 'SCOPE_STOPPED' };
  }

  const currentOwnership = authority.ownershipEpochs.get(scopeId);
  if (currentOwnership === undefined || fence.ownershipEpoch !== currentOwnership) {
    return { valid: false, reason: 'OWNERSHIP_EPOCH_STALE' };
  }

  const currentExecEpoch = authority.activeExecutionEpochs.get(executionId);
  if (currentExecEpoch === undefined || fence.executionEpoch !== currentExecEpoch) {
    return { valid: false, reason: 'EXECUTION_EPOCH_STALE' };
  }

  for (const [checklistId, targetGen] of Object.entries(fence.targetVector)) {
    const currentGen = authority.checklistGenerations.get(checklistId);
    if (currentGen === undefined || targetGen !== currentGen) {
      return { valid: false, reason: `INTENT_GENERATION_STALE:${checklistId}` };
    }
  }

  return { valid: true };
}
