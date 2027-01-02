import { randomUUID } from 'node:crypto';
import type { MemoryEntry, MemoryPatch, MemoryStore } from '@agent-idea/memory';
import { redactSecrets } from '@agent-idea/workspace';
import { z } from 'zod';

const envelope = {
  id: z.string().min(1).max(128),
  projectId: z.string().regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,127}$/u),
};

export const AddGuidance = z.object({
  ...envelope, type: z.literal('MEMORY_ADD_GUIDANCE'), kind: z.enum(['norm', 'preference']),
  content: z.string().trim().min(1).max(280).refine(text =>
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(text) && redactSecrets(text) === text &&
    !/(?:\b(?:api[_-]?key|password|passwd|secret|authorization|access[_-]?token)\s*[:=]|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i.test(text)),
}).strict();
export const RemoveGuidance = z.object({
  ...envelope, type: z.literal('MEMORY_REMOVE_GUIDANCE'), memoryId: z.string().min(1).max(180),
}).strict();

type GuidanceRequest = z.infer<typeof AddGuidance> | z.infer<typeof RemoveGuidance>;

/** Only the desktop's explicit user action can create this provenance.
 * Conversation owns the patch, while the advisory entry belongs to the project. */
export function guidancePatch(store: MemoryStore, request: GuidanceRequest, now: number): MemoryPatch | undefined {
  const { projectId } = request;
  if (store.projectId !== projectId) return;
  const agentId = 'conversation-' + projectId;
  const operations: MemoryPatch['operations'] = [];
  if (request.type === 'MEMORY_ADD_GUIDANCE') {
    const id = 'guidance-' + randomUUID();
    const sourceRefs = ['user-guidance:' + id];
    const entry: MemoryEntry = {
      id, kind: request.kind, content: request.content, scope: { projectId }, sourceRefs,
      evidenceKind: 'reported', validity: 'active', retentionClass: 'user-guidance',
      createdAt: now, confidence: 1, significance: 0.75, memoryRevision: 1,
      applicableWhen: [], counterexamples: [], derivedFromRefs: [], falsificationConditions: [],
    };
    operations.push({ op: 'ADD', entry, targetIds: [id], sourceRefs });
  } else {
    const entry = store.show(request.memoryId);
    if (!entry || entry.scope.projectId !== projectId || entry.retentionClass !== 'user-guidance' ||
        (entry.kind !== 'norm' && entry.kind !== 'preference') ||
        !entry.sourceRefs.includes('user-guidance:' + entry.id)) return;
    const targetIds = [entry.id];
    const sourceRefs = entry.sourceRefs;
    // Exclude every derived entry before deleting the original content.
    operations.push({ op: 'DERIVATION_INVALIDATE', targetIds, sourceRefs }, { op: 'FORGET', targetIds, sourceRefs });
  }
  return {
    id: 'patch-' + randomUUID(), agentId, baseHead: store.getHead(agentId),
    contextEpoch: store.getValidityEpoch(), generationVector: {}, observedThrough: 'user-' + now, operations,
  };
}

export function memoryRow(entry: MemoryEntry) {
  const { id, kind, content, validity, evidenceKind, confidence, significance, retentionClass, createdAt,
    memoryRevision, scope, sourceRefs, applicableWhen, supersededBy } = entry;
  return { id, kind, content, validity, evidenceKind, confidence, significance, retentionClass, createdAt,
    memoryRevision, agentId: scope.agentId, sourceRefs, applicableWhen, supersededBy };
}
