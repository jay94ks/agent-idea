import type { Clock, Role } from '@agent-idea/contracts';
import { checkRoleMemoryAllowlist } from './allowlist.js';
import type { MemoryStore } from './memory-store.js';
import type { CognitiveSignal, MemoryEntry, RubricLabel } from './types.js';

export const RUBRIC_VALUES: Record<RubricLabel, number> = {
  NONE: 0.0,
  LOW: 0.3,
  MEDIUM: 0.65,
  HIGH: 0.95,
};

export interface Stage2RubricAssessment {
  memoryId: string;
  relevance: RubricLabel;
  expectedUtility: RubricLabel;
  confidence: RubricLabel;
  sensitivity?: number; // default 0.50
  cueFamily: string;
}

export class RecallEngine {
  private lastInjectionTurn = new Map<string, number>(); // `${agentId}:${cueFamily}` -> primaryTurnCount
  private primaryTurns = new Map<string, number>(); // agentId -> completed eligible primary turns

  constructor(
    private readonly store: MemoryStore,
    private readonly clock: Clock,
  ) {}

  recordPrimaryTurn(agentId: string): number {
    const next = (this.primaryTurns.get(agentId) ?? 0) + 1;
    this.primaryTurns.set(agentId, next);
    return next;
  }

  /**
   * Cooldown D (ADAPTIVE_MEMORY.md §5):
   * - No prior injection: D = 1
   * - n <= 2: D = 0
   * - n > 2: D = min(1, (n - 2) / 4)
   */
  computeCooldownD(agentId: string, cueFamily: string): number {
    const key = `${agentId}:${cueFamily}`;
    const last = this.lastInjectionTurn.get(key);
    if (last === undefined) return 1;
    const current = this.primaryTurns.get(agentId) ?? 0;
    const n = Math.max(0, current - last);
    if (n <= 2) return 0;
    return Math.min(1, (n - 2) / 4);
  }

  /**
   * Stage 1: filter by scope/validity/allowlist, lexical match, deterministic ID tie-break, cap at 8.
   */
  retrieveCandidates(agentId: string, role: Role, query: string): MemoryEntry[] {
    const now = this.clock.now();
    const matches = this.store
      .search(agentId, query, now)
      .filter((e) => checkRoleMemoryAllowlist(role, e).allowed)
      .sort((a, b) => b.significance - a.significance || a.id.localeCompare(b.id));
    return matches.slice(0, 8);
  }

  /**
   * Stage 2: deterministic rubric scoring & gates (R>=0.45, C>=0.50, I>=0.25, A>=0.60, top-K=3).
   */
  evaluateSpontaneousRecall(
    agentId: string,
    role: Role,
    contextEpoch: number,
    generationVector: Record<string, number>,
    assessments: Stage2RubricAssessment[],
  ): CognitiveSignal[] {
    const signals: Array<{ score: number; signal: CognitiveSignal }> = [];
    const now = this.clock.now();

    for (const a of assessments) {
      const entry = this.store.show(a.memoryId);
      if (!entry || entry.validity !== 'active') continue;
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) continue;
      if (!checkRoleMemoryAllowlist(role, entry).allowed) continue;

      const R = RUBRIC_VALUES[a.relevance];
      const I = RUBRIC_VALUES[a.expectedUtility];
      const C = RUBRIC_VALUES[a.confidence];
      const S = a.sensitivity ?? 0.5;
      const D = this.computeCooldownD(agentId, a.cueFamily);

      if (R < 0.45 || C < 0.5 || I < 0.25) continue;
      const A = D * (0.35 * R + 0.2 * S + 0.3 * I + 0.15 * C);
      if (A < 0.6) continue;

      const sig: CognitiveSignal = {
        memoryValidityEpoch: this.store.getValidityEpoch(),
        sourceMemoryRevisions: [{ id: entry.id, revision: entry.memoryRevision }],
        id: `sig-${entry.id}-${now}`,
        type: 'RECALL',
        contextEpoch,
        generationVector: { ...generationVector },
        content: entry.content,
        sourceRefs: [...entry.sourceRefs],
        relevance: R,
        confidence: C,
        expectedUtility: I,
        novelty: D,
        expiresAt: now + 60_000,
        authority: 'advisory',
      };
      signals.push({ score: A, signal: sig });
    }

    signals.sort((x, y) => y.score - x.score || x.signal.id.localeCompare(y.signal.id));
    const selected = signals.slice(0, 3);

    const turn = this.primaryTurns.get(agentId) ?? 0;
    for (let i = 0; i < selected.length; i++) {
      const cueFamily = assessments.find(
        (x) => x.memoryId === selected[i]!.signal.sourceMemoryRevisions[0]?.id,
      )?.cueFamily;
      if (cueFamily) {
        this.lastInjectionTurn.set(`${agentId}:${cueFamily}`, turn);
      }
    }

    return selected.map((s) => s.signal);
  }

  /**
   * Freshness check at composition/dispatch boundary (ADAPTIVE_MEMORY.md §3).
   */
  isSignalFresh(signal: CognitiveSignal): boolean {
    if (signal.memoryValidityEpoch !== this.store.getValidityEpoch()) return false;
    if (signal.expiresAt <= this.clock.now()) return false;
    for (const ref of signal.sourceMemoryRevisions) {
      if (this.store.isTombstoned(ref.id)) return false;
      const entry = this.store.show(ref.id);
      if (!entry || entry.validity !== 'active' || entry.memoryRevision !== ref.revision) {
        return false;
      }
    }
    return true;
  }
}
