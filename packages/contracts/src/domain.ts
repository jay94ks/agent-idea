import { z } from 'zod';
import type { Activity } from './proposals.js';

export const RoleSchema = z.enum([
  'conversation',
  'coordinator',
  'executor',
  'reviewer',
  'reporter',
]);
export type Role = z.infer<typeof RoleSchema>;

export const ChecklistStateSchema = z.enum([
  'NEW',
  'DOC',
  'PENDING',
  'EXEC',
  'VERIFY',
  'DONE',
  'ARCHIVED',
  'REFORM',
  'CANCELLED',
]);
export type ChecklistState = z.infer<typeof ChecklistStateSchema>;

export const MilestoneStateSchema = z.enum([
  'PLANNED',
  'READY',
  'ASSIGNED',
  'RUNNING',
  'HANDOFF',
  'VERIFYING',
  'SUCCEEDED',
  'FAILED',
  'BLOCKED',
  'CANCELLED',
  'SUPERSEDED',
]);
export type MilestoneState = z.infer<typeof MilestoneStateSchema>;

export const SessionStateSchema = z.enum([
  'IDLE',
  'RUNNABLE',
  'RUNNING',
  'WAITING',
  'STOPPING',
  'FAILED',
  'CLOSED',
]);
export type SessionState = z.infer<typeof SessionStateSchema>;

export const EffectStateSchema = z.enum([
  'PREPARED',
  'DISPATCH_AUTHORIZED',
  'DISPATCHED',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED_BEFORE_DISPATCH',
  'CANCEL_REQUESTED',
  'UNKNOWN',
]);
export type EffectState = z.infer<typeof EffectStateSchema>;

export const DeskResponseSchema = z.object({
  decision: z.enum(['answer', 'approve', 'reject', 'revise']),
  choice: z.string().trim().min(1).max(240).optional(),
  comment: z.string().trim().min(1).max(4000).optional(),
}).strict();
export type DeskResponse = z.infer<typeof DeskResponseSchema>;
export interface DeskTarget {
  kind: 'checklist' | 'milestone';
  id: string;
  title: string;
  generations: Record<string, number>;
  revision?: number;
  ownershipEpoch?: number;
}
export interface DeskRequest {
  id: string;
  sourceMessageId: string;
  timestamp: number;
  kind: 'question' | 'approval' | 'plan-review';
  title: string;
  description?: string;
  options?: string[];
  targets: DeskTarget[];
  response?: DeskResponse;
}

export interface ChecklistRecord {
  id: string;
  subject: string;
  reasonId: string;
  /** Missing on pre-research records. An absent activity never confers research access. */
  activity?: Activity;
  requiresSourceChange?: boolean;
  generation: number;
  state: ChecklistState;
  activeDocumentRef?: string;
  /** Last successful Coordinator binding. Intake or a plan alone does not populate this. */
  specification?: { generation: number; sha256: string };
}

export interface SpecificationEvidence {
  checklistId: string;
  generation: number;
  docRef?: string;
  authored?: ChecklistRecord['specification'];
  observedSha256?: string;
  status: 'UNCONFIRMED' | 'UNAVAILABLE' | 'CHANGED' | 'EARLIER_GENERATION' | 'MATCH';
}

export interface MilestoneRecord {
  id: string;
  revision: number;
  /** Live executor assignments started for this milestone and its pinned targets. */
  liveAttemptCount?: number;
  /** Snapshot taken when the latest live assignment started, retained in the journal per attempt. */
  specificationEvidence?: SpecificationEvidence[];
  targetChecklistGenerations: Record<string, number>;
  dependencyIds: string[];
  state: MilestoneState;
  assignedSessionId?: string;
  ownerCoordinatorId: string;
  ownershipEpoch: number;
  workGroupId: string;
  title?: string;
  description?: string;
  acceptanceCriteria?: string[];
  handoffRef?: string;
  reviewVerdict?: string;
  reviewSummary?: string;
  assignedModel?: string;
  modelSelectionRationale?: string;
  sandboxProfile?: {
    backend?: string;
    allowNetwork?: boolean;
    blastRadiusNote?: string;
  };
}

export interface ExecutionAttempt {
  attemptId: string;
  milestoneId: string;
  milestoneRevision: number;
  sessionId: string;
  executionEpoch: number;
  ownershipEpoch: number;
  targetVector: Record<string, number>;
  leaseExpiresAt: number;
  status: 'ACTIVE' | 'CHECKPOINTED' | 'COMPLETED' | 'FENCED' | 'FAILED';
}

export interface OwnershipRecord {
  scopeId: string;
  coordinatorSessionId: string;
  ownershipEpoch: number;
}

export interface FenceVector {
  safetyEpoch: number;
  ownershipEpoch: number;
  executionEpoch: number;
  targetVector: Record<string, number>;
}

export interface EffectRecord {
  operationId: string;
  projectId: string;
  executionId: string;
  targetHash: string;
  argsHash: string;
  safetyEpoch: number;
  ownershipEpoch: number;
  executionEpoch: number;
  idempotencyKey?: string;
  state: EffectState;
  outcome?: unknown;
  updatedAt: number;
}

export interface BudgetLimits {
  applicationMaxTokens: number;
  projectMaxTokens: number;
  workGroupMaxTokens: number;
  executionMaxTokens: number;
  controlReservedTokens: number;
}

export interface BudgetReservation {
  reservationId: string;
  projectId: string;
  workGroupId?: string;
  executionId?: string;
  lane: 'WORK' | 'CONTROL';
  reservedTokens: number;
  actualTokens?: number;
  status: 'RESERVED' | 'SETTLED' | 'UNKNOWN';
  createdAt: number;
  settledAt?: number;
}
