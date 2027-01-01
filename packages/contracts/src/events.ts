import { z } from 'zod';

export const DurabilitySchema = z.enum(['EPHEMERAL', 'JOURNALED', 'DURABLE']);
export type Durability = z.infer<typeof DurabilitySchema>;

export const LiveEventSchema = z.object({
  projectId: z.string().min(1),
  runtimeEpoch: z.string().min(1),
  eventId: z.string().min(1),
  liveSeq: z.number().int().nonnegative(),
  journalSeq: z.number().int().positive().optional(),
  kind: z.string().min(1),
  durability: DurabilitySchema,
  sourceId: z.string().min(1),
  causationIds: z.array(z.string()),
  correlationId: z.string().optional(),
  generationVector: z.record(z.string(), z.number().int().nonnegative()).optional(),
  assignmentEpoch: z.number().int().nonnegative().optional(),
  payload: z.unknown(),
});
export type LiveEvent = z.infer<typeof LiveEventSchema>;

export const MessageKindSchema = z.enum([
  'ASSIGN',
  'REFORM_NOTICE',
  'STOP',
  'CHECKPOINT_REQUEST',
  'QUESTION',
  'ANSWER',
  'CONTRACT_SHARE',
  'ARTIFACT_READY',
  'PROGRESS',
  'CHECKPOINT',
  'EXECUTION_COMPLETE',
  'BLOCKED',
  'REPLAN_REQUEST',
  'HANDOFF_REQUEST',
  'HANDOFF_RESPONSE',
  'REVIEW_REQUEST',
  'REVIEW_FINDINGS',
  'REVIEW_DISPOSITION',
  'VERIFY_REQUEST',
  'VERDICT',
  'REPORT_REQUEST',
  'REPORT_DISCREPANCY',
  'ASSIGNMENT_REVISED',
  'REPORT_READY',
  'INTERMEDIATE_REPORT_REQUEST',
  'USER_FEEDBACK',
  'REVIEW_DECISION',
  'FEEDBACK_DISPOSITION',
  'CAPABILITY_CHANGED',
  'LEASE_REVOKED',
]);
export type MessageKind = z.infer<typeof MessageKindSchema>;

export const SessionEnvelopeSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  recipientSequence: z.number().int().nonnegative(),
  correlationId: z.string().optional(),
  replyTo: z.string().optional(),
  deadline: z.number().int().optional(),
  generationVector: z.record(z.string(), z.number().int().nonnegative()),
  kind: MessageKindSchema,
  payload: z.unknown(),
});
export type SessionEnvelope = z.infer<typeof SessionEnvelopeSchema>;
