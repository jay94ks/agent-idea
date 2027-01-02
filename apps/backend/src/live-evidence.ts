import type { ChecklistRecord, MilestoneRecord } from '@agent-idea/contracts';
import type { ToolCallItem } from '@agent-idea/model-openai';
import type { AttachmentManifest } from './chat-attachments.js';
import type { Draw } from './dice.js';
import { isXaiMediaTool } from './xai-media.js';

export const LIVE_ATTEMPT_LIMIT = 2;

/** A hint for a second intake check. This never enqueues work on its own. */
export function needsIntakeCheck(text: string): boolean {
  const request = text.trim();
  if (!request || request.startsWith('/status')) return false;
  // JS \b misses Hangul. Match an actual request ending, not the mention of a study.
  if (/(?:연구|조사|탐구|분석)(?:를|을)?\s*해\s*(?:줘|주세요|주시기 바랍니다|주십시오)(?=$|[\s.!。！])/u.test(request) ||
      /^(?:please\s+(?:research|investigate)|investigate|research\s+(?:whether|how|why|what))\s+\S/im.test(request)) return true;
  return request.length >= 30 &&
    (/\b(add|build|create|implement|upgrade|fix|refactor|design|test|verify|render)\b/i.test(request) ||
      /(?:만들어|(?:추가|구현|수정|업그레이드|개선|개발|적용)해)\s*(?:줘|주세요|주십시오)(?=$|[\s.!。！])/u.test(request));
}

export function liveAttempts(ms: MilestoneRecord): number {
  if (ms.liveAttemptCount !== undefined) return ms.liveAttemptCount;
  // Before D-4.19-R, the Controller only stored the number in the handoff path.
  // During RUNNING the previous handoff, if present, belongs to an earlier attempt.
  const previous = Number(ms.handoffRef?.match(/^\.agent-idea\/docs\/handoffs\/[^/]+-\d+-a(\d+)\.md$/)?.[1] ?? 0);
  if (ms.state === 'RUNNING') return previous + 1;
  return previous || (ms.state === 'VERIFYING' || ms.state === 'FAILED' ? 1 : 0);
}

export function exhaustedTargets(milestones: Record<string, MilestoneRecord>): Map<string, number> {
  const targets = new Map<string, number>();
  for (const ms of Object.values(milestones)) {
    if ((ms.state !== 'FAILED' && ms.state !== 'BLOCKED') || liveAttempts(ms) < LIVE_ATTEMPT_LIMIT) continue;
    for (const [id, generation] of Object.entries(ms.targetChecklistGenerations)) {
      targets.set(id, Math.max(targets.get(id) ?? 0, generation));
    }
  }
  return targets;
}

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

export interface ExecutorAssignment {
  milestoneId: string;
  revision: number;
  generationVector: MilestoneRecord['targetChecklistGenerations'];
  handoffRef: string;
  implementation: boolean;
  investigation?: boolean;
  /** Local to this attempt. Never import receipts from a warm session's history. */
  searchReceipts?: Array<{ id: string; sources: number; hasSummary: boolean }>;
  handoffWritten: boolean;
}

const rejectionMessages = {
  EMPTY_RESEARCH_HANDOFF: 'Write the research findings, evidence and limitations in the assigned HANDOFF.',
  EXECUTOR_CHECKLIST_ID_FORBIDDEN: 'Executors cannot set checklistId. Omit that field and write the assigned HANDOFF using docRef and content.',
  WRONG_HANDOFF_REF: 'Wrong assignment HANDOFF reference. Use the exact current handoffRef.',
  HANDOFF_NOT_WRITTEN: 'The assigned HANDOFF has not been written. Complete documents.write successfully before execution.checkpoint.',
};

function assignmentTarget(call: ToolCallItem, assignment: ExecutorAssignment):
  'unchanged' | 'docRef' | 'handoffRef' | keyof typeof rejectionMessages {
  const key = call.name === 'documents.write' ? 'docRef' : call.name === 'execution.checkpoint' ? 'handoffRef' : undefined;
  if (!key) return 'unchanged';
  const args = (call.parsedArguments ?? {}) as Record<string, unknown>;
  if (Object.hasOwn(args, 'checklistId')) return 'EXECUTOR_CHECKLIST_ID_FORBIDDEN';
  if (key === 'docRef' && assignment.investigation &&
      (typeof args.content !== 'string' || !args.content.trim())) return 'EMPTY_RESEARCH_HANDOFF';
  if (key === 'handoffRef' && !Object.hasOwn(args, key)) {
    return assignment.handoffWritten ? 'unchanged' : 'HANDOFF_NOT_WRITTEN';
  }
  if (typeof args[key] !== 'string') return 'WRONG_HANDOFF_REF';
  const ref = args[key].replaceAll('\\', '/').replace(/^\.agent-idea\/docs\//, '');
  // Implementation notes have a separate gateway grant and never count as a HANDOFF.
  if (key === 'docRef' && assignment.implementation && /^notes\/[^/]+\.md$/.test(ref)) return 'unchanged';
  const expected = assignment.handoffRef;
  const path = '.agent-idea/docs/' + ref;
  if (path !== expected && path !== expected.replace(/-\d+-a\d+\.md$/, '.md')) return 'WRONG_HANDOFF_REF';
  if (key === 'handoffRef' && !assignment.handoffWritten) return 'HANDOFF_NOT_WRITTEN';
  return key;
}

// Only the current slot's exact shortened name is unambiguous. Never redirect another
// attempt or milestone. Keep the original provider call untouched for tool pairing.
export function assignedCall(call: ToolCallItem, assignment: ExecutorAssignment): ToolCallItem | undefined {
  const key = assignmentTarget(call, assignment);
  if (key === 'unchanged') return call;
  if (key !== 'docRef' && key !== 'handoffRef') return undefined;
  const parsedArguments = { ...(call.parsedArguments as Record<string, unknown>), [key]: assignment.handoffRef };
  return { ...call, parsedArguments, argumentsJson: JSON.stringify(parsedArguments) };
}

export function assignmentRejection(call: ToolCallItem, assignment: ExecutorAssignment):
  { ok: false; summary: string; output: string; sourceChanged?: false } {
  const error = assignmentTarget(call, assignment);
  if (error === 'unchanged' || error === 'docRef' || error === 'handoffRef') throw new Error('EXPECTED_REJECTED_ASSIGNMENT_CALL');
  const summary = rejectionMessages[error];
  return { ok: false, summary, output: JSON.stringify({ error, expected: assignment.handoffRef, guidance: summary }) };
}

export function executorReminder(round: number, limit: number, implementation = true, saved = false, reads = 0, investigation = false): string | undefined {
  const remaining = limit - round;
  if (investigation && !implementation) {
    if (remaining === 1) return 'Final tool round. Submit research findings, sources, document paths and remaining uncertainty in the assigned HANDOFF, then execution.checkpoint.';
    if (remaining === 2) return 'Finish the research synthesis and check citations and document links now. Reserve one round for the assigned HANDOFF and checkpoint.';
    if (round === Math.floor(limit / 2) || reads >= 2) {
      return (saved ? 'Check the research documents against primary sources.' : 'Synthesize the investigation into a reader-facing result now.') +
        ' Distinguish evidence, model-dependent predictions, hypotheses and unknowns. A justified limit or negative finding is useful.';
    }
    return;
  }
  if (remaining === 1) return 'Final tool round. Write the assigned HANDOFF and execution.checkpoint now. Distinguish verified work, failed checks and pending items.';
  if (remaining === 2) return 'Two tool rounds left. Verify the actual result, identify any unfinished work and reserve the last round for the HANDOFF and checkpoint.';
  if (round === Math.floor(limit / 2) || reads >= 2) {
    if (!implementation) return 'Verify the current result without source edits. Avoid repeated reads. Report missing evidence and unavailable checks.';
    return (saved ? 'A saved helper is partial progress. Finish wiring it into the production path before verification.'
      : 'Apply the assigned changes now. A diagnostic probe alone cannot fulfill implementation.') +
      ' Batch independent actions. Avoid repeating reads. If blocked, name the blocker and unfinished work.';
  }
}

export function handoffPath(milestoneId: string, sessionId: string, attempt: number, startedAt: number): string {
  const segment = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  return `.agent-idea/docs/handoffs/${segment(milestoneId)}-${segment(sessionId)}-${startedAt}-a${attempt}.md`;
}

export function hasSourceEdit(steps: ReadonlyArray<{ label: string; status: string; sourceChanged?: boolean }>): boolean {
  return steps.some(({ label, status, sourceChanged }) => status === 'done' &&
    (label === 'builtin.image_generation' || isXaiMediaTool(label) || sourceChanged === true));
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
  messages: ReadonlyArray<{ id: string; role: string; text: string; attachments?: AttachmentManifest[]; advisoryDraws?: Draw[] }>,
): string {
  const ids = new Set(checklists.map(c => c.reasonId));
  const sources = messages.filter(m => m.role === 'user' && ids.has(m.id));
  return sources.map(m => JSON.stringify({
    messageId: m.id,
    checklistIds: checklists.filter(c => c.reasonId === m.id).map(c => c.id),
    originalRequest: m.text,
    advisoryDraws: m.advisoryDraws,
    attachments: m.attachments?.map(({ id, name, mimeType, sizeBytes, sha256, scope }) =>
      ({ id, name, mimeType, sizeBytes, sha256, scope })),
  })).join('\n');
}
