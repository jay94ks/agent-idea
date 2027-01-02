import type { ChecklistRecord, Role } from '@agent-idea/contracts';
import type { RecallEngine } from '@agent-idea/memory';

/** Local search only. Keep session history, generated prompts and attachment metadata out. */
export function checklistCue(
  scope: readonly Pick<ChecklistRecord, 'subject' | 'reasonId'>[],
  messages: readonly { id: string; role: string; text: string }[],
) {
  const reasons = new Set(scope.map(c => c.reasonId));
  const requests = messages.filter(m => m.role === 'user' && reasons.has(m.id));
  return [...scope.map(c => c.subject), ...requests.map(m => m.text)].join('\n');
}

export function selectReminders(
  recall: RecallEngine, agentId: string, role: Role, contextEpoch: number, cue: string,
) {
  if (!cue.trim()) return [];
  const candidates = recall.retrieveCandidates(agentId, role, cue, { spontaneous: true });
  return recall.evaluateSpontaneousRecall(agentId, role, contextEpoch, {}, candidates.map(c => ({
    memoryId: c.id,
    relevance: 'MEDIUM',
    expectedUtility: 'MEDIUM',
    confidence: c.evidenceKind === 'observed' ? 'HIGH' : 'MEDIUM',
  })), { deferDelivery: true });
}
