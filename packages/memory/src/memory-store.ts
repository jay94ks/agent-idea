import type { Role } from '@agent-idea/contracts';
import { checkRoleMemoryAllowlist } from './allowlist.js';
import type { MemoryCommit, MemoryEntry, MemoryPatch } from './types.js';

export interface MemoryStoreSnapshot {
  projectId: string;
  memoryValidityEpoch: number;
  heads: Record<string, string>;
  commits: MemoryCommit[];
  entries: MemoryEntry[];
  reverseProvenance: Record<string, string[]>;
  tombstones: string[];
}

export class MemoryStore {
  private heads = new Map<string, string>(); // agentId -> commitId
  private commits = new Map<string, MemoryCommit>();
  private entries = new Map<string, MemoryEntry>();
  private reverseProvenance = new Map<string, Set<string>>(); // sourceId -> derivedIds
  private tombstones = new Set<string>();
  private memoryValidityEpoch = 1;

  constructor(
    public readonly projectId: string,
    private readonly agentRoles: Map<string, Role>,
  ) {}

  getHead(agentId: string): string {
    return this.heads.get(agentId) ?? 'HEAD_INIT';
  }

  getValidityEpoch(): number {
    return this.memoryValidityEpoch;
  }

  roleFor(agentId: string): Role | undefined {
    return this.agentRoles.get(agentId);
  }

  isTombstoned(id: string): boolean {
    return this.tombstones.has(id);
  }

  applyPatch(patch: MemoryPatch): { committed: boolean; commit?: MemoryCommit; reason?: string } {
    const currentHead = this.getHead(patch.agentId);
    if (patch.baseHead !== currentHead) {
      return {
        committed: false,
        reason: `CAS_HEAD_MISMATCH:${patch.baseHead}!=${currentHead}`,
      };
    }

    const role = this.agentRoles.get(patch.agentId);
    if (!role) {
      return { committed: false, reason: `UNKNOWN_AGENT:${patch.agentId}` };
    }

    // Validate all operations before mutating
    for (const op of patch.operations) {
      if (op.op === 'ADD' || op.op === 'UPDATE' || op.op === 'MERGE' || op.op === 'COMPRESS') {
        if (!op.entry) return { committed: false, reason: `MISSING_ENTRY:${op.op}` };
        if (op.entry.scope.projectId !== this.projectId) {
          return { committed: false, reason: `CROSS_PROJECT_MEMORY_DENIED:${op.entry.scope.projectId}` };
        }
        const allow = checkRoleMemoryAllowlist(role, op.entry);
        if (!allow.allowed) {
          return { committed: false, reason: allow.reason };
        }
      }
      // PROMOTE cannot mutate binding requirements directly (INV-08)
      if (op.op === 'PROMOTE') {
        // Promotion is only a proposal record; never mutates binding intent
      }
    }

    for (const op of patch.operations) {
      if (op.op === 'ADD' || op.op === 'UPDATE' || op.op === 'MERGE' || op.op === 'COMPRESS') {
        const entry = { ...op.entry! };
        this.entries.set(entry.id, entry);
        for (const parentRef of entry.derivedFromRefs) {
          let set = this.reverseProvenance.get(parentRef);
          if (!set) {
            set = new Set();
            this.reverseProvenance.set(parentRef, set);
          }
          set.add(entry.id);
        }
      } else if (op.op === 'DEACTIVATE') {
        for (const tid of op.targetIds) {
          const e = this.entries.get(tid);
          if (e) e.validity = 'historical';
        }
      } else if (op.op === 'PURGE' || op.op === 'FORGET') {
        this.memoryValidityEpoch += 1;
        for (const tid of op.targetIds) {
          this.tombstones.add(tid);
          this.entries.delete(tid);
        }
      } else if (op.op === 'DERIVATION_INVALIDATE') {
        this.invalidateTransitively(op.targetIds);
      }
    }

    const commitId = `mc-${patch.agentId}-${this.commits.size + 1}`;
    const commit: MemoryCommit = {
      id: commitId,
      parentIds: currentHead === 'HEAD_INIT' ? [] : [currentHead],
      agentId: patch.agentId,
      contextEpoch: patch.contextEpoch,
      observedThrough: patch.observedThrough,
      patchRef: patch.id,
      resultingHeadRef: commitId,
      relatedExecutionIds: [],
      sourceRefs: patch.operations.flatMap((o) => o.sourceRefs),
    };
    this.commits.set(commitId, commit);
    this.heads.set(patch.agentId, commitId);
    return { committed: true, commit };
  }

  /**
   * Transitive forgetting (ADAPTIVE_MEMORY.md §3): bumps memoryValidityEpoch immediately,
   * tombstones affected refs, and traverses reverse provenance edges to invalidate derivatives.
   */
  invalidateTransitively(rootIds: string[]): string[] {
    this.memoryValidityEpoch += 1;
    const invalidated: string[] = [];
    const queue = [...rootIds];
    const visited = new Set<string>();

    while (queue.length > 0) {
      const id = queue.shift()!;
      if (visited.has(id)) continue;
      visited.add(id);
      this.tombstones.add(id);
      const entry = this.entries.get(id);
      if (entry) {
        entry.validity = 'invalidated';
      }
      invalidated.push(id);

      const children = this.reverseProvenance.get(id);
      if (children) {
        for (const childId of children) {
          if (!visited.has(childId)) queue.push(childId);
        }
      }
    }
    return invalidated;
  }

  search(agentId: string, query: string, now: number): MemoryEntry[] {
    const role = this.agentRoles.get(agentId);
    if (!role) return [];
    const q = query.trim().toLowerCase();
    const tokens = q
      .split(/[\s,.;:!?()[\]{}"'`/\\|-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);

    const scored: Array<{ entry: MemoryEntry; exact: number; tokenHits: number }> = [];
    for (const e of this.entries.values()) {
      if (this.tombstones.has(e.id)) continue;
      if (e.validity !== 'active') continue;
      if (e.expiresAt !== undefined && e.expiresAt <= now) continue;
      if (e.scope.projectId !== this.projectId) continue;
      if (!checkRoleMemoryAllowlist(role, e).allowed) continue;

      const haystack = `${e.content} ${e.kind} ${e.applicableWhen.join(' ')} ${e.sourceRefs.join(' ')}`.toLowerCase();
      if (!q) {
        scored.push({ entry: e, exact: 1, tokenHits: 1 });
        continue;
      }
      const exact = haystack.includes(q) ? 1 : 0;
      const tokenHits = tokens.filter((t) => haystack.includes(t)).length;
      if (exact || tokenHits > 0) {
        scored.push({ entry: e, exact, tokenHits });
      }
    }
    scored.sort(
      (a, b) =>
        b.exact - a.exact ||
        b.tokenHits - a.tokenHits ||
        b.entry.significance - a.entry.significance ||
        a.entry.id.localeCompare(b.entry.id),
    );
    return scored.map((s) => s.entry);
  }

  show(id: string): MemoryEntry | undefined {
    if (this.tombstones.has(id)) return undefined;
    return this.entries.get(id);
  }

  log(agentId: string): MemoryCommit[] {
    return [...this.commits.values()].filter((c) => c.agentId === agentId);
  }

  diff(commitIdA: string, commitIdB: string): { from: MemoryCommit | undefined; to: MemoryCommit | undefined } {
    return { from: this.commits.get(commitIdA), to: this.commits.get(commitIdB) };
  }

  listEntries(role?: Role): MemoryEntry[] {
    return [...this.entries.values()].filter((e) => {
      if (this.tombstones.has(e.id)) return false;
      if (e.validity !== 'active') return false;
      if (role && !checkRoleMemoryAllowlist(role, e).allowed) return false;
      return true;
    });
  }

  exportSnapshot(): MemoryStoreSnapshot {
    const heads: Record<string, string> = {};
    for (const [agentId, head] of this.heads.entries()) {
      heads[agentId] = head;
    }
    const reverseProvenance: Record<string, string[]> = {};
    for (const [parentId, children] of this.reverseProvenance.entries()) {
      reverseProvenance[parentId] = [...children];
    }
    return {
      projectId: this.projectId,
      memoryValidityEpoch: this.memoryValidityEpoch,
      heads,
      commits: [...this.commits.values()].map((c) => ({
        ...c,
        parentIds: [...c.parentIds],
        relatedExecutionIds: [...c.relatedExecutionIds],
        sourceRefs: [...c.sourceRefs],
      })),
      entries: [...this.entries.values()].map((e) => ({
        ...e,
        scope: { ...e.scope },
        sourceRefs: [...e.sourceRefs],
        applicableWhen: [...e.applicableWhen],
        counterexamples: [...e.counterexamples],
        derivedFromRefs: [...e.derivedFromRefs],
        falsificationConditions: [...e.falsificationConditions],
      })),
      reverseProvenance,
      tombstones: [...this.tombstones],
    };
  }

  importSnapshot(snapshot: MemoryStoreSnapshot): void {
    if (snapshot.projectId !== this.projectId) {
      throw new Error(`CROSS_PROJECT_SNAPSHOT_DENIED:${snapshot.projectId}!=${this.projectId}`);
    }
    this.memoryValidityEpoch = snapshot.memoryValidityEpoch;
    this.heads.clear();
    for (const [agentId, head] of Object.entries(snapshot.heads ?? {})) {
      this.heads.set(agentId, head);
    }
    this.commits.clear();
    for (const commit of snapshot.commits ?? []) {
      this.commits.set(commit.id, {
        ...commit,
        parentIds: [...(commit.parentIds ?? [])],
        relatedExecutionIds: [...(commit.relatedExecutionIds ?? [])],
        sourceRefs: [...(commit.sourceRefs ?? [])],
      });
    }
    this.tombstones.clear();
    for (const tid of snapshot.tombstones ?? []) {
      this.tombstones.add(tid);
    }
    this.entries.clear();
    for (const entry of snapshot.entries ?? []) {
      if (entry.scope?.projectId !== this.projectId) continue;
      const agentRole = entry.scope.agentId ? this.agentRoles.get(entry.scope.agentId) : undefined;
      if (agentRole && !checkRoleMemoryAllowlist(agentRole, entry).allowed) {
        continue;
      }
      this.entries.set(entry.id, {
        ...entry,
        scope: { ...entry.scope },
        sourceRefs: [...(entry.sourceRefs ?? [])],
        applicableWhen: [...(entry.applicableWhen ?? [])],
        counterexamples: [...(entry.counterexamples ?? [])],
        derivedFromRefs: [...(entry.derivedFromRefs ?? [])],
        falsificationConditions: [...(entry.falsificationConditions ?? [])],
      });
    }
    this.reverseProvenance.clear();
    for (const [parentId, children] of Object.entries(snapshot.reverseProvenance ?? {})) {
      this.reverseProvenance.set(parentId, new Set(children));
    }
  }
}
