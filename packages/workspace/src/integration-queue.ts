import type { Clock } from '@agent-idea/contracts';
import type { GitWorkspaceManager } from './git-workspace.js';

export type IntegrationState =
  | 'QUEUED'
  | 'STAGING'
  | 'PARKED_RESOLUTION'
  | 'PARKED_REVIEW'
  | 'READY_TO_PUBLISH'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'BLOCKED'
  | 'SUPERSEDED';

export interface IntegrationRequest {
  requestId: string;
  workGroupId: string;
  targetRef: string;
  sourceCommit: string;
  baseHeadAtEnqueue: string;
  candidateCommit?: string;
  reviewedCandidateCommit?: string;
  reviewVerdict?: 'PASS' | 'FAIL' | 'STALE';
  state: IntegrationState;
  displacements: number;
  enqueuedAt: number;
  fenced?: boolean;
}

export interface StabilizationWindow {
  groupId: string;
  targetRef: string;
  expiresAtMono: number;
}

export class IntegrationQueue {
  private queues = new Map<string, IntegrationRequest[]>(); // targetRef -> queue
  private activeReservationRef: string | null = null;
  private stabilizationWindows = new Map<string, StabilizationWindow>(); // targetRef -> window
  private usedStabilizationGroups = new Set<string>();

  constructor(
    private readonly gitManager: GitWorkspaceManager,
    private readonly clock: Clock,
    private readonly stabilizationMs = 120_000,
  ) {}

  enqueue(req: Omit<IntegrationRequest, 'state' | 'displacements' | 'enqueuedAt'>): IntegrationRequest {
    const list = this.getQueue(req.targetRef);
    const existing = list.find((r) => r.requestId === req.requestId);
    if (existing) return existing;

    const entry: IntegrationRequest = {
      ...req,
      state: 'QUEUED',
      displacements: 0,
      enqueuedAt: this.clock.monotonicNow(),
    };
    list.push(entry);
    return entry;
  }

  markFenced(requestId: string, targetRef: string): void {
    const entry = this.getQueue(targetRef).find((r) => r.requestId === requestId);
    if (entry && entry.state !== 'PUBLISHED') {
      entry.fenced = true;
      entry.state = 'SUPERSEDED';
    }
  }

  parkForResolution(requestId: string, targetRef: string): void {
    const entry = this.getQueue(targetRef).find((r) => r.requestId === requestId);
    if (entry) entry.state = 'PARKED_RESOLUTION';
    if (this.activeReservationRef === targetRef) {
      this.activeReservationRef = null;
    }
  }

  reenterReady(
    requestId: string,
    targetRef: string,
    candidateCommit: string,
    reviewedCandidateCommit: string,
    reviewVerdict: 'PASS' | 'FAIL' | 'STALE',
  ): void {
    const entry = this.getQueue(targetRef).find((r) => r.requestId === requestId);
    if (!entry || entry.fenced) return;
    entry.candidateCommit = candidateCommit;
    entry.reviewedCandidateCommit = reviewedCandidateCommit;
    entry.reviewVerdict = reviewVerdict;
    entry.state = 'READY_TO_PUBLISH';
  }

  /**
   * Attempts single-flight CAS publication for an eligible READY_TO_PUBLISH request (INV-04).
   * Enforces: candidateCommit === reviewedCandidateCommit, reviewVerdict === 'PASS', and actual HEAD === baseHeadAtEnqueue.
   */
  tryPublish(
    repoDir: string,
    targetRef: string,
    requestId: string,
  ): { published: boolean; reason?: string; displaced?: boolean } {
    if (this.activeReservationRef !== null) {
      return { published: false, reason: 'REF_RESERVATION_BUSY' };
    }

    const list = this.getQueue(targetRef);
    const entry = list.find((r) => r.requestId === requestId);
    if (!entry) return { published: false, reason: 'REQUEST_NOT_FOUND' };
    if (entry.fenced || entry.state === 'SUPERSEDED') {
      return { published: false, reason: 'REQUEST_SUPERSEDED' };
    }
    if (entry.state !== 'READY_TO_PUBLISH') {
      return { published: false, reason: `INVALID_STATE:${entry.state}` };
    }

    // Check stabilization window if another group owns it
    const win = this.stabilizationWindows.get(targetRef);
    if (win) {
      if (this.clock.monotonicNow() >= win.expiresAtMono) {
        this.stabilizationWindows.delete(targetRef);
      } else if (win.groupId !== entry.workGroupId) {
        return { published: false, reason: `STABILIZATION_WINDOW_ACTIVE:${win.groupId}` };
      }
    }

    // INV-04: Published candidate must equal exact reviewed candidate
    if (
      !entry.candidateCommit ||
      entry.candidateCommit !== entry.reviewedCandidateCommit ||
      entry.reviewVerdict !== 'PASS'
    ) {
      return { published: false, reason: 'CANDIDATE_NOT_CURRENTLY_REVIEWED_PASS' };
    }

    this.activeReservationRef = targetRef;
    try {
      entry.state = 'PUBLISHING';
      const actualHead = this.gitManager.getHead(repoDir, targetRef);
      if (actualHead !== entry.baseHeadAtEnqueue) {
        // HEAD moved while parked -> displace & require rebase/re-review
        entry.displacements += 1;
        entry.state = 'PARKED_RESOLUTION';

        if (
          entry.displacements >= 2 &&
          !this.usedStabilizationGroups.has(entry.workGroupId)
        ) {
          this.usedStabilizationGroups.add(entry.workGroupId);
          this.stabilizationWindows.set(targetRef, {
            groupId: entry.workGroupId,
            targetRef,
            expiresAtMono: this.clock.monotonicNow() + this.stabilizationMs,
          });
        }
        return { published: false, displaced: true, reason: 'TARGET_HEAD_MOVED' };
      }

      const cas = this.gitManager.publishRefCAS(
        repoDir,
        targetRef,
        entry.candidateCommit,
        entry.baseHeadAtEnqueue,
      );
      if (!cas.published) {
        entry.state = 'PARKED_RESOLUTION';
        return { published: false, reason: cas.reason };
      }

      entry.state = 'PUBLISHED';
      if (win && win.groupId === entry.workGroupId) {
        this.stabilizationWindows.delete(targetRef);
      }
      return { published: true };
    } finally {
      this.activeReservationRef = null;
    }
  }

  getStabilizationWindow(targetRef: string): StabilizationWindow | undefined {
    return this.stabilizationWindows.get(targetRef);
  }

  private getQueue(targetRef: string): IntegrationRequest[] {
    let list = this.queues.get(targetRef);
    if (!list) {
      list = [];
      this.queues.set(targetRef, list);
    }
    return list;
  }
}
