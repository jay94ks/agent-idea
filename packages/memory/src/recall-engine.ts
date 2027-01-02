import { createHash, randomUUID } from 'node:crypto';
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
  /** Optional classification for older callers. Never controls suppression. */
  cueFamily?: string;
}

const lifetime = 60_000;
const maxRecent = 12;
const maxActivity = 50;
// Only these public action names may appear in history. Never retain tool arguments.
export const citationActions: ReadonlySet<string> = new Set([
  'intake.propose', 'plan.propose', 'documents.write', 'execution.checkpoint',
  'review.submit_verdict', 'report.submit', 'workspace.read', 'documents.read', 'deliverable.verify',
]);
const maxCooldowns = 64;
const maxCandidates = 8;
const cooldownTurns = 6;
const labels = Object.values(RUBRIC_VALUES);

// Display history, never prompt input. Text and provenance are resolved from the active revision.
interface SignalPin {
  citedVia?: string;
  id: string;
  agentId: string;
  role: Role;
  memoryId: string;
  revision: number;
  epoch: number;
  issuedAt: number;
  relevance: number;
  confidence: number;
  expectedUtility: number;
  sensitivity: number;
  novelty: number;
  deliveredAt?: number;
  citedAt?: number;
}

interface RecallSnapshot {
  projectId: string;
  recent: SignalPin[];
  past: SignalPin[];
  cooldowns: Array<{ agentId: string; role: Role; memoryId: string; elapsed: number }>;
}

type LegacyCooldown = { agentId: string; family: string; elapsed: number };
type Injection = { role: Role; turn: number };

export interface RecallActivity {
  citedVia?: string;
  role: Role;
  status: 'selected' | 'delivered' | 'cited';
  issuedAt: number;
  deliveredAt?: number;
  citedAt?: number;
}

function activityRow(pin: SignalPin): RecallActivity {
  const { role, issuedAt, deliveredAt, citedAt } = pin;
  if (deliveredAt === undefined) return { role, issuedAt, status: 'selected' };
  if (citedAt === undefined) return { role, issuedAt, deliveredAt, status: 'delivered' };
  return { role, issuedAt, deliveredAt, citedAt, status: 'cited', ...(pin.citedVia && { citedVia: pin.citedVia }) };
}

function activation(p: SignalPin) {
  const { relevance: R, expectedUtility: I, confidence: C, sensitivity: S, novelty: D } = p;
  if (![R, C, I].every(x => labels.includes(x)) || !Number.isFinite(S) || S < 0 || S > 1 ||
      ![0.25, 0.5, 0.75, 1].includes(D) || R < 0.45 || C < 0.5 || I < 0.25) return 0;
  return D * (0.35 * R + 0.2 * S + 0.3 * I + 0.15 * C);
}

export class RecallEngine {
  private readonly lastInjectionTurn = new Map<string, Map<string, Injection>>();
  private readonly primaryTurns = new Map<string, number>();
  private recent: SignalPin[] = [];
  private history: SignalPin[] = [];
  // A snapshot is only display history. It cannot authorize a delivery or a citation.
  private readonly issued = new WeakMap<CognitiveSignal, { pin: SignalPin; previous?: Injection }>();

  constructor(
    private readonly store: MemoryStore,
    private readonly clock: Clock,
  ) {}

  recordPrimaryTurn(agentId: string): number {
    const next = (this.primaryTurns.get(agentId) ?? 0) + 1;
    this.primaryTurns.set(agentId, next);
    const active = this.lastInjectionTurn.get(agentId);
    if (active) {
      for (const [id, { turn }] of active) if (next - turn >= cooldownTurns) active.delete(id);
    }
    return next;
  }

  hasCooldown(agentId: string) {
    for (const id of this.lastInjectionTurn.get(agentId)?.keys() ?? []) {
      if (this.activeInjection(agentId, id)) return true;
    }
    return false;
  }

  private activeInjection(agentId: string, memoryId: string) {
    const active = this.lastInjectionTurn.get(agentId);
    const last = active?.get(memoryId);
    if (!last) return;
    const entry = this.store.show(memoryId);
    if (entry && last.role === this.store.roleFor(agentId) && this.eligible(entry, agentId, this.clock.now())) return last;
    active?.delete(memoryId);
  }

  /** Completed primary turns only. No injection or six elapsed turns gives D = 1. */
  computeCooldownD(agentId: string, memoryId: string): number {
    const last = this.activeInjection(agentId, memoryId);
    if (last === undefined) return 1;
    const n = (this.primaryTurns.get(agentId) ?? 0) - last.turn;
    return Math.max(0, Math.min(1, (n - 2) / 4));
  }

  private rememberInjection(agentId: string, role: Role, memoryId: string, turn: number) {
    const active = this.lastInjectionTurn.get(agentId) ?? new Map<string, Injection>();
    active.delete(memoryId);
    active.set(memoryId, { role, turn });
    if (active.size > maxCooldowns) active.delete(active.keys().next().value!);
    this.lastInjectionTurn.set(agentId, active);
  }

  private eligible(entry: MemoryEntry, agentId: string, now: number) {
    const role = this.store.roleFor(agentId);
    return role && entry.scope.projectId === this.store.projectId &&
      (entry.scope.agentId === undefined || entry.scope.agentId === agentId) &&
      entry.validity === 'active' && (entry.expiresAt === undefined || entry.expiresAt > now) &&
      checkRoleMemoryAllowlist(role, entry).allowed;
  }

  retrieveCandidates(agentId: string, role: Role, query: string, options: { spontaneous?: boolean } = {}): MemoryEntry[] {
    if (role !== this.store.roleFor(agentId)) return [];
    const now = this.clock.now();
    const ready: MemoryEntry[] = [];
    const recovering: MemoryEntry[] = [];
    for (const entry of this.store.search(agentId, query, now, options)) {
      if (!this.eligible(entry, agentId, now)) continue;
      const novelty = options.spontaneous ? this.computeCooldownD(agentId, entry.id) : 1;
      if (novelty === 1) {
        ready.push(entry);
        if (ready.length === maxCandidates) break;
      } else if (novelty >= 0.75 && recovering.length < maxCandidates) {
        // Only a strong rubric can clear the activation gate on turn five.
        recovering.push(entry);
      }
    }
    return ready.concat(recovering).slice(0, maxCandidates);
  }

  evaluateSpontaneousRecall(
    agentId: string,
    role: Role,
    contextEpoch: number,
    generationVector: Record<string, number>,
    assessments: Stage2RubricAssessment[],
    options: { deferDelivery: boolean } = { deferDelivery: false },
  ): CognitiveSignal[] {
    if (role !== this.store.roleFor(agentId)) return [];
    const now = this.clock.now();
    const best = new Map<string, { score: number; pin: SignalPin; signal: CognitiveSignal }>();
    for (const a of assessments) {
      const entry = this.store.show(a.memoryId);
      if (!entry || !this.eligible(entry, agentId, now)) continue;
      const pin: SignalPin = {
        id: randomUUID(), role,
        agentId, memoryId: entry.id, revision: entry.memoryRevision, epoch: this.store.getValidityEpoch(), issuedAt: now,
        relevance: RUBRIC_VALUES[a.relevance], confidence: RUBRIC_VALUES[a.confidence],
        expectedUtility: RUBRIC_VALUES[a.expectedUtility], sensitivity: a.sensitivity ?? 0.5,
        novelty: this.computeCooldownD(agentId, entry.id),
      };
      const score = activation(pin);
      if (score < 0.6 || (best.get(entry.id)?.score ?? 0) >= score) continue;
      const signal: CognitiveSignal = {
        ...this.display(pin, entry), memoryValidityEpoch: pin.epoch,
        sourceMemoryRevisions: [{ id: entry.id, revision: pin.revision }],
        contextEpoch, generationVector: { ...generationVector }, novelty: pin.novelty, authority: 'advisory',
      };
      best.set(entry.id, { score, pin, signal });
    }

    // Stable sort retains the search ranking for equal activation scores.
    const selected = [...best.values()].sort((x, y) => y.score - x.score).slice(0, 3);
    const pins = selected.map(row => row.pin);
    this.recent = [...pins, ...this.recent].slice(0, maxRecent);
    this.history = [...pins, ...this.history].slice(0, maxActivity);
    for (const { signal, pin } of selected) {
      this.issued.set(signal, { pin, previous: this.lastInjectionTurn.get(agentId)?.get(pin.memoryId) });
      // Direct callers consume the result immediately. A queued model input must
      // opt into deferred delivery so a suppressed selection spends no cooldown.
      if (!options.deferDelivery) this.markDelivered(signal, agentId);
    }
    return selected.map(row => row.signal);
  }

  private issuedPin(signal: CognitiveSignal, agentId?: string) {
    const issued = this.issued.get(signal);
    if (!issued || (agentId !== undefined && issued.pin.agentId !== agentId) || !this.history.includes(issued.pin)) return;
    const { pin } = issued;
    // Two queued requests can select the same item before either has sent it.
    // Keep later tool rounds of the original delivery valid for citation.
    if (pin.deliveredAt === undefined) {
      const current = this.activeInjection(pin.agentId, pin.memoryId);
      if (current && current !== issued.previous) return;
    }
    const entry = this.resolve(pin);
    const [source] = signal.sourceMemoryRevisions;
    if (!entry || signal.id !== pin.id || signal.memoryValidityEpoch !== pin.epoch ||
        signal.sourceMemoryRevisions.length !== 1 || signal.sourceRefs.length !== entry.sourceRefs.length ||
        signal.sourceRefs.some((ref, index) => entry.sourceRefs[index] !== ref) ||
        source?.id !== pin.memoryId || source.revision !== pin.revision || signal.content !== entry.content ||
        signal.expiresAt !== Math.min(pin.issuedAt + lifetime, entry.expiresAt ?? Infinity)) return;
    return issued;
  }

  /** One delivery per selection, even if later tool rounds repeat the same input. */
  markDelivered(signal: CognitiveSignal, agentId: string): boolean {
    const issued = this.issuedPin(signal, agentId);
    if (!issued || issued.pin.deliveredAt !== undefined) return false;
    issued.pin.deliveredAt = this.clock.now();
    this.rememberInjection(agentId, issued.pin.role, issued.pin.memoryId, this.primaryTurns.get(agentId) ?? 0);
    return true;
  }

  /** A model declaration only. The caller verifies the current invocation. */
  markCited(signal: CognitiveSignal, agentId: string, action?: string): boolean {
    if (action !== undefined && !citationActions.has(action)) return false;
    const issued = this.issuedPin(signal, agentId);
    const now = this.clock.now();
    if (!issued || issued.pin.deliveredAt === undefined || issued.pin.deliveredAt > now ||
        issued.pin.citedAt !== undefined) return false;
    issued.pin.citedAt = now;
    issued.pin.citedVia = action;
    return true;
  }

  private display(pin: SignalPin, entry: MemoryEntry) {
    return {
      id: pin.id,
      type: 'RECALL' as const, content: entry.content, sourceRefs: [...entry.sourceRefs],
      relevance: pin.relevance, confidence: pin.confidence, expectedUtility: pin.expectedUtility,
      expiresAt: Math.min(pin.issuedAt + lifetime, entry.expiresAt ?? Infinity),
    };
  }

  private resolve(pin: SignalPin, historical = false) {
    const now = this.clock.now();
    if (!pin || !Number.isSafeInteger(pin.issuedAt) || pin.issuedAt > now ||
        (!historical && pin.issuedAt + lifetime <= now) || pin.role !== this.store.roleFor(pin.agentId) ||
        pin.epoch !== this.store.getValidityEpoch() || activation(pin) < 0.6) return;
    const entry = this.store.show(pin.memoryId);
    if (!entry || entry.memoryRevision !== pin.revision || !this.eligible(entry, pin.agentId, now)) return;
    return entry;
  }

  recentSignals() {
    return this.recent.flatMap(pin => {
      const entry = this.resolve(pin);
      return entry ? [{ ...this.display(pin, entry), ...activityRow(pin) }] : [];
    });
  }

  /** Lifetime limits text exposure. Revocation and source expiry also remove the activity. */
  activity(): RecallActivity[] {
    return this.history.filter(pin => this.resolve(pin, true)).map(activityRow);
  }

  exportSnapshot(): RecallSnapshot {
    const cooldowns: RecallSnapshot['cooldowns'] = [];
    for (const [agentId, items] of this.lastInjectionTurn) {
      const turn = this.primaryTurns.get(agentId) ?? 0;
      for (const memoryId of items.keys()) {
        const last = this.activeInjection(agentId, memoryId);
        if (last) cooldowns.push({ agentId, role: last.role, memoryId, elapsed: turn - last.turn });
      }
    }
    const recent = this.recent.filter(pin => this.resolve(pin));
    const past = this.history.filter(pin => !recent.includes(pin) && this.resolve(pin, true));
    return { projectId: this.store.projectId, recent: recent.map(pin => ({ ...pin })), past: past.map(pin => ({ ...pin })), cooldowns };
  }

  private restorePins(rows: unknown, limit: number): SignalPin[] {
    if (!Array.isArray(rows)) return [];
    const result: SignalPin[] = [];
    const now = this.clock.now();
    for (const raw of rows.slice(0, limit) as Partial<SignalPin>[]) {
      if (!raw || !raw.agentId || !raw.memoryId) continue;
      // Older pins predate delivery tracking. Their only defensible status is selected.
      const role = this.store.roleFor(raw.agentId);
      if (!role || (raw.role !== undefined && raw.role !== role)) continue;
      const pin = raw as SignalPin;
      const { agentId, memoryId, revision, epoch, issuedAt, relevance, confidence, expectedUtility,
        sensitivity, novelty, deliveredAt, citedAt } = pin;
      if (deliveredAt !== undefined && (raw.role === undefined || !Number.isSafeInteger(deliveredAt) || deliveredAt < issuedAt ||
          deliveredAt > now || deliveredAt >= issuedAt + lifetime)) continue;
      if (citedAt !== undefined && (deliveredAt === undefined || !Number.isSafeInteger(citedAt) ||
          citedAt < deliveredAt || citedAt > now || citedAt >= issuedAt + lifetime)) continue;
      const id = typeof pin.id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(pin.id)
        ? pin.id : randomUUID();
      const citedVia = citedAt !== undefined && pin.citedVia && citationActions.has(pin.citedVia) ? pin.citedVia : undefined;
      const clean = { id, role, agentId, memoryId, revision, epoch, issuedAt, relevance, confidence, citedVia,
        expectedUtility, sensitivity, novelty, deliveredAt, citedAt };
      if (this.resolve(clean, true)) result.push(clean);
    }
    return result;
  }

  private legacyMemoryId(agentId: string, family: string) {
    // Older snapshots stored a digest of the cue, usually the memory kind.
    // Never infer a delivery from a selection or guess between matching pins.
    if (typeof family !== 'string' || !/^[a-f0-9]{64}$/.test(family)) return;
    let match: string | undefined;
    for (const pin of this.history) {
      if (pin.agentId !== agentId || pin.deliveredAt === undefined) continue;
      const entry = this.store.show(pin.memoryId);
      if (typeof entry?.kind !== 'string' || createHash('sha256').update(entry.kind).digest('hex') !== family) continue;
      if (match !== undefined) return;
      match = entry.id;
    }
    return match;
  }

  /** Restore only references and elapsed cooldowns. A reload is not a recall opportunity. */
  restoreSnapshot(value: unknown) {
    const data = value as Partial<RecallSnapshot> | undefined;
    if (!data || data.projectId !== this.store.projectId) return;
    // Signals may have expired while the application was closed. Keep their
    // outcome if the source remains valid, without bringing back the text.
    const recent = this.restorePins(data.recent, maxRecent);
    this.recent = recent.filter(pin => this.resolve(pin));
    this.history = [...recent, ...this.restorePins(data.past, maxActivity - recent.length)];
    this.lastInjectionTurn.clear();
    if (!Array.isArray(data.cooldowns)) return;
    const rows: Array<RecallSnapshot['cooldowns'][number] | LegacyCooldown> = data.cooldowns;
    for (const p of rows.slice(0, maxCooldowns * 5)) {
      if (!p || typeof p.agentId !== 'string' || !Number.isInteger(p.elapsed) || p.elapsed < 0 || p.elapsed >= cooldownTurns) continue;
      const role = this.store.roleFor(p.agentId);
      if (!role) continue;
      let memoryId: string | undefined;
      if ('family' in p) {
        if ('memoryId' in p || 'role' in p) continue;
        memoryId = this.legacyMemoryId(p.agentId, p.family);
      } else if (p.role === role && typeof p.memoryId === 'string') {
        memoryId = p.memoryId;
      }
      if (!memoryId) continue;
      const entry = this.store.show(memoryId);
      if (!entry || !this.eligible(entry, p.agentId, this.clock.now())) continue;
      this.rememberInjection(p.agentId, role, memoryId, (this.primaryTurns.get(p.agentId) ?? 0) - p.elapsed);
    }
  }

  isSignalFresh(signal: CognitiveSignal, agentId?: string): boolean {
    // Shared domain knowledge may be eligible for multiple roles. The selected
    // signal still belongs to one role and one in-memory engine.
    if (signal.type === 'RECALL') return !!this.issuedPin(signal, agentId);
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
