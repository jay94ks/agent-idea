import {
  type ReviewPhase,
  type ReviewVerdict,
  ReviewVerdictSchema,
  type RiskTier,
} from '@agent-idea/contracts';

export interface TierSelectionInput {
  reversibleLocalOnly: boolean;
  touchesSensitiveOrMigration: boolean;
  touchesPublicContractOrDeps: boolean;
  uncertainBlastRadius: boolean;
  recommendedTier?: RiskTier;
}

export interface WorkGroupReviewBudget {
  workGroupId: string;
  correctiveRoundsUsed: number;
  continuationGranted: boolean;
  maxCorrectiveRounds: number;
  exhausted: boolean;
}

export class ReviewPolicyEngine {
  private budgets = new Map<string, WorkGroupReviewBudget>();

  selectTier(input: TierSelectionInput): RiskTier {
    let tier: RiskTier = 'STANDARD';
    if (input.touchesSensitiveOrMigration || input.uncertainBlastRadius) {
      tier = 'HIGH_ASSURANCE';
    } else if (input.reversibleLocalOnly && !input.touchesPublicContractOrDeps) {
      tier = 'LOW';
    }

    if (input.recommendedTier) {
      const rank: Record<RiskTier, number> = { LOW: 1, STANDARD: 2, HIGH_ASSURANCE: 3 };
      if (rank[input.recommendedTier] > rank[tier]) {
        tier = input.recommendedTier;
      }
    }
    return tier;
  }

  getRequiredPhases(tier: RiskTier, planOnly = false): ReviewPhase[][] {
    if (planOnly) return [['PLAN']];
    switch (tier) {
      case 'LOW':
        return [['RESULT']];
      case 'STANDARD':
        return [['PLAN', 'PREFLIGHT'], ['RESULT']];
      case 'HIGH_ASSURANCE':
        return [['PLAN'], ['PREFLIGHT'], ['RESULT']];
    }
  }

  recordVerdict(
    workGroupId: string,
    rawVerdict: unknown,
    expectedOwnershipEpoch: number,
    expectedGenVector: Record<string, number>,
    isCorrectiveRound: boolean,
  ): { accepted: boolean; verdict?: ReviewVerdict; budgetExhausted?: boolean; reason?: string } {
    const parsed = ReviewVerdictSchema.safeParse(rawVerdict);
    if (!parsed.success) {
      return { accepted: false, reason: `INVALID_VERDICT_SCHEMA:${parsed.error.message}` };
    }
    const verdict = parsed.data;

    if (verdict.ownershipEpoch !== expectedOwnershipEpoch) {
      return { accepted: false, reason: 'STALE_OWNERSHIP_EPOCH' };
    }

    for (const [k, v] of Object.entries(expectedGenVector)) {
      if (verdict.generationVector[k] !== v) {
        return { accepted: false, reason: `STALE_GENERATION_VECTOR:${k}` };
      }
    }

    let budget = this.budgets.get(workGroupId);
    if (!budget) {
      budget = {
        workGroupId,
        correctiveRoundsUsed: 0,
        continuationGranted: false,
        maxCorrectiveRounds: 2,
        exhausted: false,
      };
      this.budgets.set(workGroupId, budget);
    }

    if (isCorrectiveRound) {
      if (budget.correctiveRoundsUsed >= budget.maxCorrectiveRounds) {
        budget.exhausted = true;
        return {
          accepted: false,
          budgetExhausted: true,
          reason: 'REVIEW_CORRECTIVE_BUDGET_EXHAUSTED',
        };
      }
      budget.correctiveRoundsUsed += 1;
      if (budget.correctiveRoundsUsed >= budget.maxCorrectiveRounds) {
        budget.exhausted = true;
      }
    }

    return { accepted: true, verdict, budgetExhausted: budget.exhausted };
  }

  grantContinuation(workGroupId: string): boolean {
    const budget = this.budgets.get(workGroupId);
    if (!budget || budget.continuationGranted) return false;
    budget.continuationGranted = true;
    budget.maxCorrectiveRounds = 4; // hard cap 4 across the group
    budget.exhausted = budget.correctiveRoundsUsed >= budget.maxCorrectiveRounds;
    return true;
  }

  getBudget(workGroupId: string): WorkGroupReviewBudget | undefined {
    return this.budgets.get(workGroupId);
  }
}
