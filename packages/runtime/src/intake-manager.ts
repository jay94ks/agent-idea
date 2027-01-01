import {
  type AcceptedIntentGroup,
  type IntakeProposal,
  IntakeProposalSchema,
  type IntentDraft,
} from '@agent-idea/contracts';

export interface IntakeValidationResult {
  acceptedGroups: AcceptedIntentGroup[];
  createdDrafts: IntentDraft[];
  rejectedReasons: string[];
}

export class IntakeManager {
  private committedRevision = 0;
  private processedProposalIds = new Set<string>();
  private drafts = new Map<string, IntentDraft>();
  private acceptedGroups = new Map<string, AcceptedIntentGroup>();

  processProposal(
    rawProposal: unknown,
    promptText: string,
    conversationId: string,
  ): IntakeValidationResult {
    const parsed = IntakeProposalSchema.safeParse(rawProposal);
    if (!parsed.success) {
      return {
        acceptedGroups: [],
        createdDrafts: [],
        rejectedReasons: [`INVALID_INTAKE_PROPOSAL:${parsed.error.message}`],
      };
    }

    const proposal: IntakeProposal = parsed.data;
    if (this.processedProposalIds.has(proposal.proposalId)) {
      return { acceptedGroups: [], createdDrafts: [], rejectedReasons: [] };
    }

    if (proposal.expectedRevision !== this.committedRevision) {
      return {
        acceptedGroups: [],
        createdDrafts: [],
        rejectedReasons: [
          `STALE_REVISION:${proposal.expectedRevision}!=${this.committedRevision}`,
        ],
      };
    }

    const acceptedGroups: AcceptedIntentGroup[] = [];
    const createdDrafts: IntentDraft[] = [];
    const rejectedReasons: string[] = [];

    for (const group of proposal.groups) {
      const clauseIds = new Set(group.clauses.map((c) => c.clauseId));

      // Validate sourceSpans & relation endpoints
      let groupValid = true;
      for (const c of group.clauses) {
        if (c.sourceSpan.start > c.sourceSpan.end || c.sourceSpan.end > promptText.length) {
          rejectedReasons.push(`INVALID_SOURCE_SPAN:${c.clauseId}`);
          groupValid = false;
        }
      }
      for (const rel of group.relations) {
        if (!clauseIds.has(rel.from) || !clauseIds.has(rel.to)) {
          rejectedReasons.push(`INVALID_RELATION_ENDPOINT:${rel.from}->${rel.to}`);
          groupValid = false;
        }
      }
      if (!groupValid) continue;

      // If any clause is UNRESOLVED or has a clarification, keep the whole dependent group as a linked IntentDraft (INV-10)
      const unresolvedClauses = group.clauses.filter(
        (c) => c.normativeForce === 'UNRESOLVED' || c.clarification !== undefined,
      );

      if (unresolvedClauses.length > 0) {
        const draft: IntentDraft = {
          id: `draft-${proposal.proposalId}-${group.groupId}`,
          projectId: proposal.projectId,
          conversationId,
          sourceGroupRef: group.groupId,
          candidateInterpretations: unresolvedClauses.flatMap(
            (c) => c.clarification?.alternatives ?? [c.text],
          ),
          affectedScope: group.clauses.flatMap((c) => c.requestedScope.deliverables),
          pinnedTargetVersions: {},
          status: 'OPEN',
          resultingChecklistRefs: [],
        };
        this.drafts.set(draft.id, draft);
        createdDrafts.push(draft);
        continue;
      }

      // Commit independent clear group atomically; praise/NONBINDING never creates execution authority
      this.committedRevision += 1;
      const accepted: AcceptedIntentGroup = {
        groupRef: group.groupId,
        proposalRef: proposal.proposalId,
        acceptedClauseRefs: group.clauses.map((c) => c.clauseId),
        relationRefs: group.relations.map((r) => `${r.from}->${r.to}:${r.type}`),
        dispositionRefs: group.clauses.map((c) => c.proposedDisposition),
        sourceRefs: [...proposal.sourceRefs, proposal.promptRef],
        grantedScopeRefs: group.clauses
          .filter((c) => c.activity === 'PLAN' || c.activity === 'IMPLEMENT')
          .map((c) => `${c.activity}:${c.clauseId}`),
        committedRevision: this.committedRevision,
      };
      this.acceptedGroups.set(accepted.groupRef, accepted);
      acceptedGroups.push(accepted);
    }

    this.processedProposalIds.add(proposal.proposalId);
    return { acceptedGroups, createdDrafts, rejectedReasons };
  }

  resolveDraft(
    draftId: string,
    resolutionPromptRef: string,
    resultingChecklistRefs: string[],
  ): IntentDraft | undefined {
    const draft = this.drafts.get(draftId);
    if (!draft || draft.status !== 'OPEN') return undefined;
    draft.status = 'RESOLVED';
    draft.resolutionPromptRef = resolutionPromptRef;
    draft.resultingChecklistRefs = [...resultingChecklistRefs];
    return draft;
  }

  /**
   * Enforces PLAN-only scope: a PLAN-only checklist cannot authorize target file writes or implementation dispatch.
   */
  canDispatchImplementation(groupRef: string): boolean {
    const group = this.acceptedGroups.get(groupRef);
    if (!group) return false;
    return group.grantedScopeRefs.some((s) => s.startsWith('IMPLEMENT:'));
  }

  getDraft(draftId: string): IntentDraft | undefined {
    return this.drafts.get(draftId);
  }

  getCommittedRevision(): number {
    return this.committedRevision;
  }
}
