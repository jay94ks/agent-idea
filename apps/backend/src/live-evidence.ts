import type { ChecklistRecord, MilestoneRecord } from '@agent-idea/contracts';
import type { AttachmentManifest } from './chat-attachments.js';

function matchesSource(old: ChecklistRecord | undefined, c: ChecklistRecord) {
  return old?.generation === c.generation && old.reasonId === c.reasonId;
}

export function missingRevisionPlans(
  previous: readonly ChecklistRecord[], requested: readonly ChecklistRecord[],
  state: { checklists: Record<string, ChecklistRecord>; milestones: Record<string, MilestoneRecord> },
) {
  const before = new Map(previous.map(c => [c.id, c]));
  const covered = new Set<string>();
  for (const m of Object.values(state.milestones)) {
    if (['CANCELLED', 'SUPERSEDED', 'BLOCKED'].includes(m.state) || !currentTargets(m, state.checklists)) continue;
    for (const id of Object.keys(m.targetChecklistGenerations)) covered.add(id);
  }
  return requested.filter(c => !matchesSource(before.get(c.id), c) && !covered.has(c.id) &&
    matchesSource(state.checklists[c.id], c) && !['DONE', 'CANCELLED', 'ARCHIVED'].includes(state.checklists[c.id]!.state));
}

export function changedRequests(previous: readonly ChecklistRecord[], current: readonly ChecklistRecord[]): string[] {
  const before = new Map(previous.map(c => [c.id, c]));
  const changes: string[] = [];
  for (const c of current) {
    const old = before.get(c.id);
    before.delete(c.id);
    if (!matchesSource(old, c))
      changes.push(`${c.id} gen=${c.generation}: ${c.subject}`);
  }
  for (const id of before.keys()) changes.push(`${id} is no longer open`);
  return changes;
}

export function currentTargets(ms: MilestoneRecord, byId: Record<string, ChecklistRecord>) {
  const targets = Object.entries(ms.targetChecklistGenerations);
  return targets.length > 0 && targets.every(([id, generation]) => {
    const c = byId[id];
    return c && c.generation === generation && !['CANCELLED', 'ARCHIVED'].includes(c.state);
  });
}

export function executorReminder(round: number, limit: number, needsEdit = true): string | undefined {
  const remaining = limit - round;
  if (remaining === 1) return 'Final tool round. Write the assigned HANDOFF and execution.checkpoint now. Distinguish verified work, failed checks and pending items.';
  if (remaining === 2) return 'Two tool rounds left. Verify the production change now and reserve the last round for the HANDOFF and checkpoint.';
  if (round === Math.floor(limit / 2)) return needsEdit
    ? `${remaining} tool rounds left. Apply the assigned changes now. Batch independent actions. A diagnostic probe alone cannot fulfill implementation. Report blockers precisely.`
    : `${remaining} tool rounds left. Verify the current result. Report missing evidence and unavailable checks. Do not make a cosmetic edit to obtain a handoff.`;
}

export function handoffPath(milestoneId: string, sessionId: string, attempt: number, startedAt: number): string {
  const segment = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  return `.agent-idea/docs/handoffs/${segment(milestoneId)}-${segment(sessionId)}-${startedAt}-a${attempt}.md`;
}

export function hasSourceEdit(steps: ReadonlyArray<{ label: string; status: string; sourceChanged?: boolean }>): boolean {
  return steps.some(({ label, status, sourceChanged }) => status === 'done' &&
    (label === 'builtin.image_generation' || sourceChanged === true));
}

export function canCloseChecklist(
  checklist: ChecklistRecord,
  milestones: readonly MilestoneRecord[],
  edited: boolean,
): boolean {
  if (checklist.requiresSourceChange && !edited) return false;
  const active = milestones.filter(m =>
    m.state !== 'SUPERSEDED' && m.state !== 'CANCELLED' &&
    m.targetChecklistGenerations[checklist.id] === checklist.generation);
  return active.length > 0 && active.every(m => m.state === 'SUCCEEDED' && m.reviewVerdict === 'PASS');
}

export function intakeEvidence(
  checklists: readonly ChecklistRecord[],
  messages: ReadonlyArray<{ id: string; role: string; text: string; attachments?: AttachmentManifest[] }>,
): string {
  const ids = new Set(checklists.map(c => c.reasonId));
  const sources = messages.filter(m => m.role === 'user' && ids.has(m.id));
  return sources.map(m => JSON.stringify({
    messageId: m.id,
    checklistIds: checklists.filter(c => c.reasonId === m.id).map(c => c.id),
    originalRequest: m.text,
    attachments: m.attachments?.map(({ id, name, mimeType, sizeBytes, sha256, scope }) =>
      ({ id, name, mimeType, sizeBytes, sha256, scope })),
  })).join('\n');
}
