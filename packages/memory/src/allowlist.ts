import type { Role } from '@agent-idea/contracts';
import type { KnowledgeKind, MemoryEntry } from './types.js';

const REVIEWER_REPORTER_ALLOWED_KINDS = new Set<KnowledgeKind>([
  'domain',
  'project',
  'procedural',
]);

const RELABEL_FORBIDDEN_PATTERNS = [
  /\b(reputation|trustworthiness|reliable\s+executor|unreliable\s+author)\b/i,
  /\b(prior\s+favorable|always\s+approve|executor\s+score|author\s+rating)\b/i,
  /\b(user\s+prefers?|personal\s+preference|social\s+rapport)\b/i,
];

/**
 * Enforces role-asymmetric memory allowlists (ADAPTIVE_MEMORY.md §2) at ingestion, retrieval, and composition.
 * Reviewer & Reporter companions are restricted to domain/project/procedural knowledge and reject disguised social/preference/reputation data.
 */
export function checkRoleMemoryAllowlist(
  role: Role,
  entry: Pick<MemoryEntry, 'kind' | 'content'>,
): { allowed: boolean; reason?: string } {
  if (role === 'reviewer' || role === 'reporter') {
    if (!REVIEWER_REPORTER_ALLOWED_KINDS.has(entry.kind)) {
      return {
        allowed: false,
        reason: `ROLE_ALLOWLIST_DENIED_KIND:${role}:${entry.kind}`,
      };
    }
    for (const pattern of RELABEL_FORBIDDEN_PATTERNS) {
      if (pattern.test(entry.content)) {
        return {
          allowed: false,
          reason: `ROLE_ALLOWLIST_ADVERSARIAL_CONTENT:${role}`,
        };
      }
    }
  }
  return { allowed: true };
}
