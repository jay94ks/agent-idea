import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { MilestoneRecord } from '@agent-idea/contracts';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { redactSecrets } from '@agent-idea/workspace';
import { currentTargets } from './live-evidence.js';

const Reference = z.object({
  excerpt: z.string().trim().min(1).max(2000),
  milestoneId: z.string().min(1).optional(),
}).strict();

type Source = { id: string; text: string };
type Status = 'QUEUED' | 'INCLUDED_IN_INPUT' | 'EXPIRED';
type Receipt = { sourceMessageId: string; milestoneId: string; status: Status };
type Notice = (sessionId: string, receipt: Receipt) => void;

/** A single coordinator-owned assignment. Never retain references across warm slot reuse. */
export class AssignmentFeedback {
  private readonly references = new Map<string, { receipt: Receipt; excerpt: string; id: string }>();
  private readonly safetyEpoch: number;
  private closed = false;

  constructor(
    readonly runtime: ProjectRuntime,
    readonly milestone: MilestoneRecord,
    private readonly assignmentCurrent: () => boolean,
    private readonly notice: Notice,
  ) {
    this.safetyEpoch = runtime.getState().safetyEpoch;
  }

  private current(): boolean {
    const state = this.runtime.getState();
    const ms = this.milestone;
    const scopes = ['*', ms.id, ms.workGroupId, ms.ownerCoordinatorId, ms.assignedSessionId!,
      'conv-' + this.runtime.projectId, ...Object.keys(ms.targetChecklistGenerations)];
    return !this.closed && ms.state === 'RUNNING' && !!ms.assignedSessionId &&
      state.milestones[ms.id] === ms && state.safetyEpoch === this.safetyEpoch &&
      (state.ownershipOwners[ms.workGroupId] ?? ms.ownerCoordinatorId) === ms.ownerCoordinatorId &&
      (state.ownershipEpochs[ms.workGroupId] ?? ms.ownershipEpoch) === ms.ownershipEpoch &&
      !scopes.some(id => state.stoppedScopes.includes(id) || state.revokedSessions.includes(id) ||
        this.runtime.isScopeFenced(id)) &&
      currentTargets(ms, state.checklists) &&
      Object.keys(ms.targetChecklistGenerations).every(id => state.checklists[id]?.state !== 'DONE') &&
      this.assignmentCurrent();
  }

  /** Pin the set at ingestion. A slow front desk response cannot target a replacement. */
  static pin(runtime: ProjectRuntime, active: Iterable<AssignmentFeedback>, source: Source) {
    const snapshot = [...active].filter(a => a.runtime === runtime && a.current());
    return async (args: unknown) => {
      const parsed = Reference.safeParse(args);
      if (!parsed.success) throw new Error('INVALID_FEEDBACK_REFERENCE');
      const { excerpt, milestoneId } = parsed.data;
      if (!source.text.includes(excerpt) || redactSecrets(source.text) !== source.text ||
          /data:[^\s,]*;base64,/i.test(source.text)) throw new Error('UNSAFE_OR_UNMATCHED_EXCERPT');
      const targets = snapshot.filter(a => !milestoneId || a.milestone.id === milestoneId);
      if (targets.length > 1) throw new Error('AMBIGUOUS_ACTIVE_MILESTONE');
      if (!targets[0]) throw new Error('NO_ACTIVE_FEEDBACK_TARGET');
      return targets[0].queue(source, excerpt);
    };
  }

  private async queue(source: Source, excerpt: string): Promise<Receipt> {
    if (!this.current()) throw new Error('STALE_FEEDBACK_TARGET');
    const prior = this.references.get(source.id);
    if (prior) {
      if (prior.excerpt !== excerpt) throw new Error('FEEDBACK_ALREADY_ROUTED');
      return prior.receipt;
    }
    const ms = this.milestone;
    const from = 'conv-' + this.runtime.projectId;
    const id = 'feedback-' + createHash('sha256').update(JSON.stringify([source.id, ms.id, ms.revision,
      ms.assignedSessionId, ms.ownershipEpoch, ms.targetChecklistGenerations])).digest('hex');
    const ref = {
      sourceMessageId: source.id, milestoneId: ms.id, revision: ms.revision,
      ownerCoordinatorId: ms.ownerCoordinatorId, ownershipEpoch: ms.ownershipEpoch,
      assignedSessionId: ms.assignedSessionId, generationVector: ms.targetChecklistGenerations,
      start: source.text.indexOf(excerpt), length: excerpt.length,
    };
    const result = await this.runtime.commitDurableMutation(id, id, 'USER_FEEDBACK', from, ref);
    if (!result.committed) throw new Error(result.reason ?? 'FEEDBACK_NOT_COMMITTED');
    if (!this.current()) throw new Error('STALE_FEEDBACK_TARGET');
    const sent = this.runtime.router.send(from, ms.ownerCoordinatorId, 'USER_FEEDBACK', ref,
      { id, generationVector: ms.targetChecklistGenerations });
    if (!sent.delivered || sent.deduplicated) throw new Error(sent.reason ?? 'FEEDBACK_ALREADY_ROUTED');
    const receipt: Receipt = { sourceMessageId: source.id, milestoneId: ms.id, status: 'QUEUED' };
    this.references.set(source.id, { id, receipt, excerpt });
    this.notice(ms.ownerCoordinatorId, receipt);
    return receipt;
  }

  /** Relay only the selected advisory references at the next safe provider boundary. */
  takeForInput(): string[] {
    const messages: string[] = [];
    const ms = this.milestone;
    for (const ref of this.references.values()) {
      if (ref.receipt.status !== 'QUEUED') continue;
      const envelope = this.runtime.router.takeOrdinary(ms.ownerCoordinatorId, ref.id);
      if (envelope?.kind === 'USER_FEEDBACK' && envelope.from === 'conv-' + this.runtime.projectId && this.current()) {
        messages.push('USER_FEEDBACK_REFERENCE\n' + JSON.stringify({
          sourceMessageId: ref.receipt.sourceMessageId, milestoneId: ms.id, excerpt: ref.excerpt,
        }));
        ref.receipt = { ...ref.receipt, status: 'INCLUDED_IN_INPUT' };
        this.notice(ms.assignedSessionId!, ref.receipt);
      } else {
        ref.receipt = { ...ref.receipt, status: 'EXPIRED' };
        this.notice(ms.ownerCoordinatorId, ref.receipt);
      }
    }
    return messages;
  }

  close() {
    this.closed = true;
    this.takeForInput();
    this.references.clear();
  }
}

export type ForwardReference = ReturnType<typeof AssignmentFeedback.pin>;
