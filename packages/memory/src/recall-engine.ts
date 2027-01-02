import { createHash } from 'node:crypto';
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
  sensitivity?: number;
  cueFamily: string;
}

const lifetime = 60_000;
const maxRecent = 12;
const maxFamilies = 64;
const familyId = (family: string) => createHash('sha256').update(family).digest('hex');
const labels = Object.values(RUBRIC_VALUES);

// Display history, never prompt input. Text and provenance are resolved from the active revision.
interface SignalPin {
  agentId: string;
  memoryId: string;
  revision: number;
  epoch: number;
  issuedAt: number;
  relevance: number;
  confidence: number;
  expectedUtility: number;
  sensitivity: number;
  novelty: number;
}

interface RecallSnapshot {
  projectId: string;
  recent: SignalPin[];
  cooldowns: Array<{ agentId: string; family: string; elapsed: number }>;
}

function activation(p: SignalPin) {
  const { relevance: R, expectedUtility: I, confidence: C, sensitivity: S, novelty: D } = p;
  if (![R, C, I].every(x => labels.includes(x)) || !Number.isFinite(S) || S < 0 || S > 1 ||
      ![0.25, 0.5, 0.75, 1].includes(D) || R < 0.45 || C < 0.5 || I < 0.25) return 0;
  return D * (0.35 * R + 0.2 * S + 0.3 * I + 0.15 * C);
}

export class RecallEngine {
  private readonly lastInjectionTurn = new Map<string, Map<string, number>>();
  private readonly primaryTurns = new Map<string, number>();
  private recent: SignalPin[] = [];

  constructor(
    private readonly store: MemoryStore,
    private readonly clock: Clock,
  ) {}

  recordPrimaryTurn(agentId: string): number {
    const next = (this.primaryTurns.get(agentId) ?? 0) + 1;
    this.primaryTurns.set(agentId, next);
    const active = this.lastInjectionTurn.get(agentId);
    if (active) {
      for (const [family, turn] of active) if (next - turn >= 6) active.delete(family);
    }
    return next;
  }

  hasCooldown(agentId: string) {
    return !!this.lastInjectionTurn.get(agentId)?.size;
  }

  /** Completed primary turns only. No injection or six elapsed turns gives D = 1. */
  computeCooldownD(agentId: string, cueFamily: string): number {
    const last = this.lastInjectionTurn.get(agentId)?.get(familyId(cueFamily));
    if (last === undefined) return 1;
    const n = (this.primaryTurns.get(agentId) ?? 0) - last;
    return Math.max(0, Math.min(1, (n - 2) / 4));
  }

  private rememberInjection(agentId: string, family: string, turn: number) {
    const active = this.lastInjectionTurn.get(agentId) ?? new Map<string, number>();
    active.delete(family);
    active.set(family, turn);
    if (active.size > maxFamilies) active.delete(active.keys().next().value!);
    this.lastInjectionTurn.set(agentId, active);
  }

  private eligible(entry: MemoryEntry, agentId: string, now: number) {
    const role = this.store.roleFor(agentId);
    return role && entry.scope.projectId === this.store.projectId &&
      (entry.scope.agentId === undefined || entry.scope.agentId === agentId) &&
      entry.validity === 'active' && (entry.expiresAt === undefined || entry.expiresAt > now) &&
      checkRoleMemoryAllowlist(role, entry).allowed;
  }

  retrieveCandidates(agentId: string, role: Role, query: string): MemoryEntry[] {
    if (role !== this.store.roleFor(agentId)) return [];
    const now = this.clock.now();
    // MemoryStore already ranks exact phrases and token matches ahead of significance.
    return this.store.search(agentId, query, now).filter(e => this.eligible(e, agentId, now)).slice(0, 8);
  }

  evaluateSpontaneousRecall(
    agentId: string,
    role: Role,
    contextEpoch: number,
    generationVector: Record<string, number>,
    assessments: Stage2RubricAssessment[],
  ): CognitiveSignal[] {
    if (role !== this.store.roleFor(agentId)) return [];
    const now = this.clock.now();
    const best = new Map<string, { score: number; pin: SignalPin; signal: CognitiveSignal; family: string }>();
    for (const a of assessments) {
      const entry = this.store.show(a.memoryId);
      if (!entry || !this.eligible(entry, agentId, now) || !a.cueFamily) continue;
      const pin: SignalPin = {
        agentId, memoryId: entry.id, revision: entry.memoryRevision, epoch: this.store.getValidityEpoch(), issuedAt: now,
        relevance: RUBRIC_VALUES[a.relevance], confidence: RUBRIC_VALUES[a.confidence],
        expectedUtility: RUBRIC_VALUES[a.expectedUtility], sensitivity: a.sensitivity ?? 0.5,
        novelty: this.computeCooldownD(agentId, a.cueFamily),
      };
      const score = activation(pin);
      if (score < 0.6 || (best.get(entry.id)?.score ?? 0) >= score) continue;
      const signal: CognitiveSignal = {
        ...this.display(pin, entry), memoryValidityEpoch: pin.epoch,
        sourceMemoryRevisions: [{ id: entry.id, revision: pin.revision }],
        contextEpoch, generationVector: { ...generationVector }, novelty: pin.novelty, authority: 'advisory',
      };
      best.set(entry.id, { score, pin, signal, family: familyId(a.cueFamily) });
    }

    const selected = [...best.values()].sort((x, y) => y.score - x.score ||
      x.pin.memoryId.localeCompare(y.pin.memoryId)).slice(0, 3);
    const turn = this.primaryTurns.get(agentId) ?? 0;
    for (const row of selected) this.rememberInjection(agentId, row.family, turn);
    this.recent = [...selected.map(row => row.pin), ...this.recent].slice(0, maxRecent);
    return selected.map(row => row.signal);
  }

  private display(pin: SignalPin, entry: MemoryEntry) {
    return {
      id: 'sig-' + pin.agentId + '-' + entry.id + '-' + pin.issuedAt,
      type: 'RECALL' as const, content: entry.content, sourceRefs: [...entry.sourceRefs],
      relevance: pin.relevance, confidence: pin.confidence, expectedUtility: pin.expectedUtility,
      expiresAt: Math.min(pin.issuedAt + lifetime, entry.expiresAt ?? Infinity),
    };
  }

  private resolve(pin: SignalPin) {
    const now = this.clock.now();
    if (!pin || !Number.isSafeInteger(pin.issuedAt) || pin.issuedAt > now || pin.issuedAt + lifetime <= now ||
        pin.epoch !== this.store.getValidityEpoch() || activation(pin) < 0.6) return;
    const entry = this.store.show(pin.memoryId);
    if (!entry || entry.memoryRevision !== pin.revision || !this.eligible(entry, pin.agentId, now)) return;
    return entry;
  }

  recentSignals() {
    return this.recent.flatMap(pin => {
      const entry = this.resolve(pin);
      return entry ? [this.display(pin, entry)] : [];
    });
  }

  exportSnapshot(): RecallSnapshot {
    const cooldowns: RecallSnapshot['cooldowns'] = [];
    for (const [agentId, families] of this.lastInjectionTurn) {
      const turn = this.primaryTurns.get(agentId) ?? 0;
      for (const [family, last] of families) cooldowns.push({ agentId, family, elapsed: turn - last });
    }
    return { projectId: this.store.projectId, recent: this.recent.filter(pin => this.resolve(pin)).map(pin => ({ ...pin })), cooldowns };
  }

  /** Restore only references and elapsed cooldowns. A reload is not a recall opportunity. */
  restoreSnapshot(value: unknown) {
    const data = value as Partial<RecallSnapshot> | undefined;
    if (!data || data.projectId !== this.store.projectId) return;
    if (Array.isArray(data.recent)) {
      this.recent = data.recent.slice(0, maxRecent).filter(pin => this.resolve(pin)).map(pin => ({
        agentId: pin.agentId, memoryId: pin.memoryId, revision: pin.revision, epoch: pin.epoch, issuedAt: pin.issuedAt,
        relevance: pin.relevance, confidence: pin.confidence, expectedUtility: pin.expectedUtility,
        sensitivity: pin.sensitivity, novelty: pin.novelty,
      }));
    }
    if (!Array.isArray(data.cooldowns)) return;
    for (const p of data.cooldowns.slice(0, maxFamilies * 5)) {
      if (!p || !this.store.roleFor(p.agentId) || typeof p.family !== 'string' || !/^[a-f0-9]{64}$/.test(p.family) ||
          !Number.isInteger(p.elapsed) || p.elapsed < 0 || p.elapsed >= 6) continue;
      this.rememberInjection(p.agentId, p.family, (this.primaryTurns.get(p.agentId) ?? 0) - p.elapsed);
    }
  }

  isSignalFresh(signal: CognitiveSignal, agentId?: string): boolean {
    const now = this.clock.now();
    if (signal.memoryValidityEpoch !== this.store.getValidityEpoch() ||
        !Number.isFinite(signal.expiresAt) || signal.expiresAt <= now || !signal.sourceMemoryRevisions.length) return false;
    return signal.sourceMemoryRevisions.every(ref => {
      const entry = this.store.show(ref.id);
      return !!entry && entry.memoryRevision === ref.revision && entry.scope.projectId === this.store.projectId &&
        entry.validity === 'active' && (entry.expiresAt === undefined || entry.expiresAt > now) &&
        (!agentId || !!this.eligible(entry, agentId, now));
    });
  }
}
