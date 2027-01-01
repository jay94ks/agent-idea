import type { Association } from './types.js';

export interface MemoryFeatureFlags {
  enableUtilityAdaptation: boolean;
  enablePassiveDecay: boolean;
  enableIdleConsolidation: boolean;
  enableExperienceExperiments: boolean;
}

export const DEFAULT_MEMORY_FLAGS: MemoryFeatureFlags = {
  enableUtilityAdaptation: false,
  enablePassiveDecay: false,
  enableIdleConsolidation: false,
  enableExperienceExperiments: false,
};

export function adaptSensitivity(
  currentS: number,
  observedUtilityU: number | undefined,
  flags: MemoryFeatureFlags,
  eta = 0.1,
): number {
  if (!flags.enableUtilityAdaptation || observedUtilityU === undefined) {
    return currentS;
  }
  const u = Math.max(0, Math.min(1, observedUtilityU));
  return Math.max(0, Math.min(1, (1 - eta) * currentS + eta * u));
}

export interface ExposureTracker {
  unusedStreak: number;
  lastPenaltyAtMs: number;
}

export function applyPassiveExposurePenalty(
  assoc: Association,
  tracker: ExposureTracker,
  nowMs: number,
  flags: MemoryFeatureFlags,
): boolean {
  if (!flags.enablePassiveDecay) return false;
  const oneDayMs = 24 * 60 * 60 * 1000;
  if (tracker.unusedStreak < 3) return false;
  if (nowMs - tracker.lastPenaltyAtMs < oneDayMs) return false;

  assoc.sensitivity = Math.max(0.05, 0.98 * assoc.sensitivity);
  assoc.lastUpdatedAt = nowMs;
  tracker.unusedStreak = 0;
  tracker.lastPenaltyAtMs = nowMs;
  return true;
}

export type EvaluationVariant =
  | 'A_CUMULATIVE'
  | 'B_BOUNDED_NO_COMPANION'
  | 'C_BOUNDED_RECALL'
  | 'D_ADAPTIVE_ASSOCIATION';

export interface AblationRunMetrics {
  variant: EvaluationVariant;
  tasksCompleted: number;
  staleContextErrors: number;
  relevantRecallPrecision: number;
  totalTokens: number;
}

export function compareAblationVariants(runs: AblationRunMetrics[]): {
  variants: EvaluationVariant[];
  summary: Record<EvaluationVariant, AblationRunMetrics>;
} {
  const summary = {} as Record<EvaluationVariant, AblationRunMetrics>;
  for (const r of runs) {
    summary[r.variant] = r;
  }
  return { variants: runs.map((r) => r.variant), summary };
}
