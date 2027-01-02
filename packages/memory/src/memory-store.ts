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

// A spontaneous cue is usually a whole request. Repeated words and grammatical
// glue should not turn an incidental match into an unsolicited reminder.
const functionWords = new Set(
  ('an and are as at be been by can do for from has have if in is it of on or should that the ' +
   'their these this to was were will with you your 그리고 그러나 또한 또는 대한 대해 위한 있는 하는 해줘 주세요')
    .split(' '),
);

function cueTerms(text: string): Set<string> {
  const terms = new Set<string>();
  for (const word of text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
    if (word.length < 2 || /^\p{N}+$/u.test(word) || functionWords.has(word)) continue;
    const term = word.replace(/^([가-힣]{2,}?)(?:으로부터|에서는|에서|으로|에게|은|는|이|가|을|를|와|과|의|에|로)$/, '$1');
    if (!functionWords.has(term)) terms.add(term);
  }
  return terms;
}

// Historical receipts and task-local permissions remain searchable on demand.
// This is a relevance filter. No recalled record can grant authority.
function isTaskHistory(entry: MemoryEntry): boolean {
  if (entry.retentionClass === 'session-lesson') {
    return /^(?:Attempt pending review for |Wave \d+ review \(|Tracked requirement |Completed .+ in warm slot )/.test(entry.content);
  }
  if (entry.retentionClass !== 'session-compaction') return false;
  if (/^\w+ (?:last completed:|compacted at epoch \d+:)/.test(entry.content)) return true;
  const text = entry.content;
  return /\b(?:this (?:item|assignment|checklist|milestone|request)|the user requires?|allowed paths?)\b/i.test(text) ||
    /\bonly (?:permitted |allowed |project |new )*(?:files?|outputs?|writes?|changes?|edits?|deliverables?)\b/i.test(text) ||
    /\b(?:writes?|changes?|edits?) (?:are )?limited to\b/i.test(text) ||
    /\b(?:do not|must not|never) (?:edit|alter|change|modify|overwrite) (?:the |any )?(?:existing|original|project) files?\b/i.test(text) ||
    /(?:기존|원본)\s*파일[을은]?\s*(?:수정|변경)\s*(?:금지|불가|하지)/.test(text) ||
    /(?:이번|해당)\s*(?:작업|요청|과제|마일스톤|체크리스트)|(?:파일|문서|결과물)만\s*(?:작성|수정|변경|생성)/.test(text);
}

function rankReminders(entries: MemoryEntry[], query: string, role: Role): MemoryEntry[] {
  const requested = cueTerms(query);
  if (!requested.size) return [];
  // Count term frequency only within the caller's visible, eligible memories.
  const frequency = new Map<string, number>();
  const matches = [];
  for (const entry of entries) {
    if (isTaskHistory(entry)) continue;
    const terms = cueTerms([
      entry.content.replace(/^\w+ compacted at epoch \d+:\s*/, ''),
      ...entry.applicableWhen.filter(tag => tag !== role),
      ...entry.sourceRefs.filter(ref => !/^(?:session|epoch):/.test(ref)),
    ].join(' '));
    const hits = [...terms].filter(term => requested.has(term));
    if (!hits.length) continue;
    for (const term of hits) frequency.set(term, (frequency.get(term) ?? 0) + 1);
    matches.push({ entry, hits, exact: Number(entry.content.toLowerCase().includes(query)) });
  }
  return matches
    .map(({ entry, hits, exact }) => ({
      entry, exact, count: hits.length,
      specificity: hits.reduce((sum, term) => sum + 1 / frequency.get(term)!, 0),
    }))
    .sort((a, b) =>
      b.exact - a.exact ||
      b.count - a.count ||
      b.specificity - a.specificity ||
      Number(b.entry.evidenceKind === 'observed') - Number(a.entry.evidenceKind === 'observed') ||
      b.entry.significance - a.entry.significance ||
      b.entry.createdAt - a.entry.createdAt ||
      a.entry.id.localeCompare(b.entry.id))
    .map(({ entry }) => entry);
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

  search(agentId: string, query: string, now: number, options: { spontaneous?: boolean } = {}): MemoryEntry[] {
    const role = this.agentRoles.get(agentId);
    if (!role) return [];
    const q = query.trim().toLowerCase();
    const visible = [...this.entries.values()].filter(e =>
      !this.tombstones.has(e.id) &&
      e.validity === 'active' &&
      (e.expiresAt === undefined || e.expiresAt > now) &&
      e.scope.projectId === this.projectId &&
      (e.scope.agentId === undefined || e.scope.agentId === agentId) &&
      checkRoleMemoryAllowlist(role, e).allowed);
    if (options.spontaneous) return rankReminders(visible, q, role);

    // Explicit search still supports partial names, metadata and empty queries.
    const tokens = q
      .split(/[\s,.;:!?()[\]{}"'`/\\|-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);

    const scored: Array<{ entry: MemoryEntry; exact: number; tokenHits: number }> = [];
    for (const e of visible) {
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
