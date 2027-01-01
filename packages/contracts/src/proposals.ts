import { z } from 'zod';

export const ActivitySchema = z.enum(['DISCUSS', 'INVESTIGATE', 'PLAN', 'IMPLEMENT', 'REVIEW', 'NONE']);
export type Activity = z.infer<typeof ActivitySchema>;

export const CommunicativeIntentSchema = z.enum([
  'QUESTION',
  'APPRECIATION',
  'PREFERENCE',
  'OBSERVATION',
  'DEFECT',
  'IDEA',
  'REQUIREMENT',
  'INSTRUCTION',
  'DECISION',
  'WITHDRAWAL',
  'AUTHORIZATION',
]);
export type CommunicativeIntent = z.infer<typeof CommunicativeIntentSchema>;

export const NormativeForceSchema = z.enum([
  'NONBINDING',
  'DISCRETIONARY',
  'BINDING',
  'UNRESOLVED',
]);
export type NormativeForce = z.infer<typeof NormativeForceSchema>;

export const DispositionSchema = z.enum([
  'REPLY',
  'FORWARD',
  'RECORD_CONSTRAINT',
  'DRAFT',
  'CREATE',
  'REFORM',
  'WITHDRAW',
  'RESOLVE',
]);
export type Disposition = z.infer<typeof DispositionSchema>;

export const DeliveryLevelSchema = z.enum([
  'INTERNALLY_VERIFIED',
  'DELIVERABLE_READY',
  'APPLIED_TO_TARGET',
]);
export type DeliveryLevel = z.infer<typeof DeliveryLevelSchema>;

export const SourceSpanSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
});

export const IntentClauseSchema = z.object({
  clauseId: z.string().min(1),
  sourceSpan: SourceSpanSchema,
  text: z.string().min(1),
  activity: ActivitySchema,
  communicativeIntent: CommunicativeIntentSchema,
  normativeForce: NormativeForceSchema,
  targetRefs: z.array(z.string()),
  requestedScope: z.object({
    deliverables: z.array(z.string()),
    actions: z.array(z.string()),
    constraints: z.array(z.string()),
    deliveryLevel: DeliveryLevelSchema.optional(),
  }),
  delegationEvidenceRefs: z.array(z.string()),
  proposedDisposition: DispositionSchema,
  clarification: z
    .object({
      question: z.string().min(1),
      alternatives: z.array(z.string().min(1)).min(1),
      draftRef: z.string().optional(),
    })
    .optional(),
});
export type IntentClause = z.infer<typeof IntentClauseSchema>;

export const IntentRelationSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  type: z.enum(['CONDITION', 'EXCEPTION', 'DEPENDENCY', 'EXCLUSION', 'ALTERNATIVE', 'OVERRIDE']),
  sourceSpan: SourceSpanSchema,
  explanation: z.string().min(1),
});
export type IntentRelation = z.infer<typeof IntentRelationSchema>;

export const ProposalBaseSchema = z.object({
  proposalId: z.string().min(1),
  projectId: z.string().min(1),
  contextEpoch: z.number().int().nonnegative(),
  expectedRevision: z.number().int().nonnegative(),
  sourceRefs: z.array(z.string()),
});

export const IntakeProposalSchema = ProposalBaseSchema.extend({
  promptRef: z.string().min(1),
  groups: z.array(
    z.object({
      groupId: z.string().min(1),
      clauses: z.array(IntentClauseSchema).min(1),
      relations: z.array(IntentRelationSchema),
    }),
  ),
});
export type IntakeProposal = z.infer<typeof IntakeProposalSchema>;

export interface AcceptedIntentGroup {
  groupRef: string;
  proposalRef: string;
  acceptedClauseRefs: string[];
  relationRefs: string[];
  dispositionRefs: string[];
  sourceRefs: string[];
  grantedScopeRefs: string[];
  committedRevision: number;
}

export interface IntentDraft {
  id: string;
  projectId: string;
  conversationId: string;
  sourceGroupRef: string;
  candidateInterpretations: string[];
  affectedScope: string[];
  pinnedTargetVersions: Record<string, number>;
  chatQuestionRef?: string;
  status: 'OPEN' | 'RESOLVED' | 'SUPERSEDED' | 'WITHDRAWN';
  resolutionPromptRef?: string;
  resultingChecklistRefs: string[];
}

export const RiskTierSchema = z.enum(['LOW', 'STANDARD', 'HIGH_ASSURANCE']);
export type RiskTier = z.infer<typeof RiskTierSchema>;

export const ReviewPhaseSchema = z.enum(['PLAN', 'PREFLIGHT', 'RESULT']);
export type ReviewPhase = z.infer<typeof ReviewPhaseSchema>;

export const PlanProposalSchema = ProposalBaseSchema.extend({
  ownershipEpoch: z.number().int().nonnegative(),
  generationVector: z.record(z.string(), z.number().int().nonnegative()),
  operation: z.enum(['CREATE', 'REVISE', 'REANCHOR', 'SCOPE_DISCOVERY']),
  documentRefs: z.array(z.string()),
  milestones: z.array(
    z.object({
      localId: z.string().min(1),
      targetRefs: z.array(z.string()),
      objective: z.string().min(1),
      criteriaRefs: z.array(z.string()),
      dependencyRefs: z.array(z.string()),
      requestedWriteScope: z.array(z.string()),
      requestedCapabilityIds: z.array(z.string()),
      workGroupRef: z.string().optional(),
      recommendedTier: RiskTierSchema.optional(),
    }),
  ),
  removedMilestoneRefs: z.array(z.string()),
  carryForward: z
    .array(
      z.object({
        oldMilestoneRef: z.string().min(1),
        oldVector: z.record(z.string(), z.number().int().nonnegative()),
        newVector: z.record(z.string(), z.number().int().nonnegative()),
        contractAndCriteriaRefs: z.array(z.string()),
        dependencyAndEvidenceRefs: z.array(z.string()),
        compatibilityRationale: z.string().min(1),
      }),
    )
    .optional(),
  assumptions: z.array(z.string()),
});
export type PlanProposal = z.infer<typeof PlanProposalSchema>;

export const ReviewVerdictSchema = ProposalBaseSchema.extend({
  reviewRequestId: z.string().min(1),
  ownershipEpoch: z.number().int().nonnegative(),
  generationVector: z.record(z.string(), z.number().int().nonnegative()),
  coveredPhases: z.array(ReviewPhaseSchema).min(1),
  pinnedInputRefs: z.array(z.string()),
  verdict: z.enum(['PASS', 'PARTIAL', 'FAIL', 'STALE', 'BLOCKED']),
  findings: z.array(
    z.object({
      kind: z.enum(['DEFECT', 'RISK', 'SUGGESTION', 'POSITIVE', 'QUESTION']),
      criterionRef: z.string().min(1),
      evidenceRefs: z.array(z.string()),
      severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
      blocking: z.boolean(),
      rationale: z.string().min(1),
      remediation: z.string().optional(),
    }),
  ),
  limitations: z.array(z.string()),
});
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

export const AssignmentBriefSchema = z.object({
  id: z.string().min(1),
  revision: z.number().int().positive(),
  sessionId: z.string().min(1),
  role: z.enum(['executor', 'reviewer', 'reporter']),
  coordinatorId: z.string().min(1),
  ownershipEpoch: z.number().int().nonnegative(),
  specialization: z.string().min(1),
  objective: z.string().min(1),
  checklistTargets: z.array(z.object({ id: z.string().min(1), generation: z.number().int().positive() })),
  milestoneId: z.string().min(1),
  milestoneRevision: z.number().int().positive(),
  documentRefs: z.array(z.string()),
  inputArtifactRefs: z.array(z.string()),
  dependencyRefs: z.array(z.string()),
  criteriaRefs: z.array(z.string()),
  collaborationPeerIds: z.array(z.string()),
  requestedCapabilityIds: z.array(z.string()),
  constraints: z.array(z.string()),
  expectedOutputs: z.array(z.string()),
  decisionBounds: z.array(z.string()),
  inputFingerprint: z.string().min(1),
  contractRevisionRefs: z.array(z.string()),
  criteriaRevisionRefs: z.array(z.string()),
  reviewPhases: z.array(ReviewPhaseSchema).optional(),
  reviewQuestions: z.array(z.string()).optional(),
});
export type AssignmentBrief = z.infer<typeof AssignmentBriefSchema>;

export interface StatusProjection {
  projectId: string;
  runtimeEpoch: string;
  asOfSeq: number;
  asOfTime: number;
  pendingMutationsCount: number;
  activeChecklists: Array<{ id: string; subject: string; generation: number; state: string }>;
  activeMilestones: Array<{ id: string; state: string; assignedSessionId?: string }>;
  activeBlockers: string[];
  touchedFilesSummary: string[];
  stale: boolean;
}

export interface ReviewTarget {
  checklistId: string;
  generation: number;
  milestoneId?: string;
  milestoneRevision?: number;
  artifactRefs: string[];
}

export interface ReportRecord {
  id: string;
  kind: 'PROGRESS' | 'REVIEW' | 'BLOCKED' | 'FINAL';
  coordinatorId: string;
  targets: ReviewTarget[];
  snapshotRefs: string[];
  evidenceRefs: string[];
  reviewedFeedbackIds: string[];
  reviewItemIds: string[];
  deliveryLevel: DeliveryLevel;
  body: string;
  publishedMessageId?: string;
}

export interface FeedbackRecord {
  id: string;
  promptId: string;
  sourceMessageId: string;
  contextRef: string;
  reportIds: string[];
  reviewItemIds: string[];
  targets: ReviewTarget[];
  proposedIntentGroupRef: string;
  acceptedIntentGroupRef?: string;
  intentClauseRefs: string[];
  dispositionRef?: string;
  state:
    | 'RECEIVED'
    | 'ROUTED'
    | 'NEEDS_CLARIFICATION'
    | 'INCORPORATED'
    | 'DEFERRED'
    | 'DECLINED'
    | 'RESOLVED';
  ownerCoordinatorId?: string;
  dispositionRefs: string[];
}

export interface ReviewItem {
  id: string;
  reportId: string;
  target: ReviewTarget;
  question: string;
  mode: 'INFORMATIONAL' | 'OPTIONAL' | 'REQUIRED';
  state: 'OPEN' | 'APPROVED' | 'CHANGES_REQUESTED' | 'SUPERSEDED' | 'CANCELLED';
  blockedOperationRefs: string[];
  decisionFeedbackId?: string;
}
