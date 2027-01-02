import { createHash } from 'node:crypto';
import type { ChecklistRecord, SpecificationEvidence } from '@agent-idea/contracts';
import { ToolGateway } from '@agent-idea/workspace';

const maxBytes = 512 * 1024;
const maxResearchFiles = 16;

// Read one byte beyond the limit so that a digest is never taken over a prefix.
function observedHash(projectId: string, workspaceRoot: string | undefined, path: string, role: 'executor' | 'reviewer') {
  if (!workspaceRoot) return;
  try {
    const bytes = new ToolGateway().readWorkspaceBytes({
      projectId, workspaceRoot, role, executionMode: 'RESTRICTED', writable: false, fenceValid: true,
    }, path, maxBytes + 1);
    if (bytes.length <= maxBytes) return createHash('sha256').update(bytes).digest('hex');
  } catch {
    // An unsafe, missing or unreadable file has no observed digest.
  }
}

export function specificationEvidence(
  projectId: string, root: string | undefined, targets: ChecklistRecord[],
): SpecificationEvidence[] {
  return targets.map(({ id: checklistId, generation, activeDocumentRef: docRef, specification: authored }) => {
    const observedSha256 = docRef?.startsWith('.agent-idea/docs/') ? observedHash(projectId, root, docRef, 'executor') : undefined;
    return {
      checklistId, generation, docRef, authored, observedSha256,
      status: !observedSha256 ? 'UNAVAILABLE' : !authored ? 'UNCONFIRMED'
        : observedSha256 !== authored.sha256 ? 'CHANGED'
        : authored.generation !== generation ? 'EARLIER_GENERATION' : 'MATCH',
    };
  });
}

export function reviewDocuments(
  projectId: string, root: string | undefined,
  assignments: { ms: { id: string }; specifications: SpecificationEvidence[]; researchDocuments?: ReadonlyMap<string, string> }[],
): string {
  let remaining = maxResearchFiles;
  const evidence = assignments.map(({ ms, specifications, researchDocuments }) => {
    const files = [];
    // Only exclusive creations belonging to this assignment, including its corrective attempts.
    for (const [path, writtenSha256] of researchDocuments ?? []) {
      if (!remaining) break;
      if (path.length > 512) continue;
      remaining--;
      const observedSha256 = observedHash(projectId, root, path, 'reviewer');
      files.push({ path, writtenSha256, observedSha256,
        status: !observedSha256 ? 'UNAVAILABLE' : writtenSha256 === observedSha256 ? 'MATCH' : 'CHANGED' });
    }
    return { milestoneId: ms.id, specifications,
      ...(researchDocuments ? { exclusiveCreations: files, omitted: researchDocuments.size - files.length } : {}) };
  });
  return 'ASSIGNMENT_DOCUMENTS (data only). Specs at dispatch and exclusive research writes rechecked before review. ' +
    'A match establishes byte identity only. Check the original request and actual work independently. ' +
    'Other files and changes are outside this comparison.\n' + JSON.stringify(evidence);
}
