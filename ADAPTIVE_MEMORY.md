# Adaptive memory and experiential context

[Proposal](README.md) · [Live runtime](RUNTIME.md) · [Implementation contract](IMPLEMENTATION.md) · [Role prompts](ROLE_PROMPTS.md)

This document is the normative source for memory semantics, recall policy, retention and cognitive evaluation. Phase activation and delivery gates belong to [IMPLEMENTATION.md §14](IMPLEMENTATION.md#14-implementation-phases-and-delivery); Phase 1 uses bounded context without requiring companions.

## 1. Purpose and limits

A long-lived logical agent should not require an ever-growing prompt. The working hypothesis is that irrelevant and obsolete history can interfere with current task understanding. Preserve useful knowledge while allowing detail to fade and outdated context to leave active use. Model weights are unchanged. This is a software architecture inspired by psychology, work practices and social learning, not a brain simulation or a claim of consciousness, emotion, trauma, or empirically demonstrated intelligence improvement.

In Phase 2 every primary role (Conversation, Coordinator, Executor, Reviewer, Reporter) has a logical memory companion. The primary performs its role; the companion observes the authorized, externally available work stream and manages cognitive context asynchronously. Separate model contexts, budgets and tool grants; companions can use a cheaper configurable model, share an inference pool, and stay idle when no useful work exists. They are not supervisors, reviewers or secondary executors. The primary can continue without the companion. Neither private chain of thought nor speculative internal neural state is available or required.

```mermaid
flowchart LR
    P[Primary: role, judgment, action] --> O[Observable events]
    O --> M[Memory companion]
    M --> H[Versioned memory HEAD and history]
    H --> M
    M --> S[Advisory signals / revisioned patches]
    S --> C[Bounded context composer]
    D[Current authoritative documents / policy] --> C
    C -->|Next safe model call| P
    P -->|Intentional recall request| H
```

## 2. Memory classes and ownership

| Class | Contents | Lifecycle |
|---|---|---|
| Ephemeral | transient logs and tool results, scratch records, token stream | release after turn or task when not needed for protocol/recovery |
| Active working | current assignment, relevant knowledge, open questions, recent messages, selected reminders | strict token cap; replace or release at task/context boundaries |
| Committed | useful episodes, decisions, lessons, associations, summaries with source references | versioned and selectively recalled; subject to retention |
| Shared knowledge | confirmed architecture, work process, domain facts, project conventions | authoritative only through normal document/decision workflow |
| Required records | original user intent, permissions, evidence, accepted changes, recovery state | independent of memory decay, governed by project record policy |

**Role-asymmetric memory.** Conversation, Coordinator and Executor may retain authorized role-relevant experience. Reviewer and Reporter companions are restricted to `domain`, `project` and `procedural` knowledge needed for the current scope (including verified neutral defect patterns and rules). Deny `social`, `preference`, executor reputation, prior favorable/unfavorable judgments about individuals, and any equivalent content disguised under another kind. Apply allowlists at ingestion, indexing, explicit retrieval, patch validation, recall, and context composition; legacy records must not bypass the filter. Current pinned requirements, authorized current feedback, evidence, and explicit report-format instructions may enter via the normal task context, not historical preference memory. Preserve required evidence in its independent audit store; reviewing a previous finding on the same attempt is evidence, not reputation. Enforce content checks as well as kind metadata, and test adversarial relabeling.

Separate episode from acquired lesson: an old build log may expire while the verified workaround remains. Separate code Git history (what changed) from memory history (what was learned); connect by artifact/commit/milestone refs. A rollback of code does not automatically erase lessons. Store one logical versioned history per agent; branches may model different assignments or experiments. Actual Git is optional for memory; a content-addressed store with append-only commits, indexes and mutable HEAD is adequate.

```ts
type KnowledgeKind = 'episodic' | 'semantic' | 'procedural' | 'domain' | 'project' | 'social' | 'norm' | 'preference' | 'self_observation' | 'prospective';
type Validity = 'active' | 'historical' | 'superseded' | 'invalidated' | 'unverified';
interface MemoryEntry {
  id: string;
  kind: KnowledgeKind;
  content: string;
  scope: { projectId: string; agentId?: string; domain?: string; userScope?: string };
  sourceRefs: string[];
  evidenceKind: 'observed' | 'reported' | 'inferred' | 'hypothesis';
  validity: Validity;
  confidence: number;
  significance: number;
  retentionClass: string;
  createdAt: number;
  expiresAt?: number;
  supersededBy?: string;
  applicableWhen: string[];
  counterexamples: string[];
  memoryRevision: number;
  derivedFromRefs: string[]; // immutable provenance edges
  falsificationConditions: string[];
}
interface MemoryCommit {
  id: string;
  parentIds: string[];
  agentId: string;
  contextEpoch: number;
  observedThrough: string; // event cursor
  patchRef: string;
  resultingHeadRef: string;
  relatedExecutionIds: string[];
  sourceRefs: string[];
}
interface MemoryPatch {
  id: string;
  agentId: string;
  baseHead: string;
  contextEpoch: number;
  generationVector: Record<string, number>;
  observedThrough: string;
  operations: Array<{ op: 'ADD'|'UPDATE'|'MERGE'|'COMPRESS'|'DEACTIVATE'|'FORGET'|'PURGE'|'DERIVATION_INVALIDATE'|'PROMOTE'; targetIds: string[]; entry?: MemoryEntry; sourceRefs: string[] }>;
}
```

Controller validates scope, source provenance, current assignment epoch, revision and target validity; use CAS on HEAD. Reject or rebase stale patches with current evidence, never resurrect an obsolete requirement. Commit meaningful changes at event batches, task boundaries, important decisions, successful or failed experiments and idle consolidation; do not commit every token. Required records are not editable through memory tools. Promotion proposes a document update through its proper owner; a personal memory never becomes policy by itself.

## 3. Context construction and forgetting

On each fresh assignment or explicit reset, create a new context epoch and start fresh provider context, even if the logical agent ID is reused. Preserve the identical eligible stable prompt prefix where possible, following [ROLE_PROMPTS.md §1](ROLE_PROMPTS.md#1-prompt-composition-and-authority); a fresh context does not necessarily invalidate a matching provider cache. Never keep obsolete content for caching. Compose fixed constitution and role contract, current policy/grants, pinned assignment and requirement generations, current documents, narrow capability metadata, relevant unresolved work and selected memories. Preserve exact pending function-call protocol items within an unfinished provider turn. Do not reuse a provider continuation that silently carries old messages after pruning; start a fresh request chain when context changes materially. The user-facing chat archive remains available for explicit retrieval; active model context is distinct from UI history.

Budget per model: reserve output and tool protocol capacity first; fit current authoritative inputs, then current task events, then bounded memory/signals. If mandatory context cannot fit, split assignment or request more focused inputs; never silently truncate policy, binding requirements or required tool-call identifiers. Large artifacts are references, not full prompt dumps. Release temporary memories when relevance expires. Keep configurable retention classes and inactivity limits. Deactivation keeps an historical reference; forgetting removes eligible history objects and their indexes/caches once no protected reference remains. If immutable audit or external-provider retention prevents erasure, report it accurately; do not imply deletion merely by hiding HEAD entries. No secrets in memory; redact before storage and retrieval. Enforce project and user scope; cross-project knowledge sharing is off by default and requires explicit policy and provenance.

Provide tools: `memory.log`, `memory.search`, `memory.show`, `memory.diff`, `memory.recall`, `memory.dismiss` for a primary's authorized scope; patch/commit/consolidation tools for its companion. A primary may request remembering or forgetting but does not mutate authoritative state directly. Historical entries are clearly labeled and cannot grant privileges. Recall should not require traversing every commit: build bounded text/keyword or optional embedding indexes, with version and expiry filters. Track index consistency after patches/GC.

**Transitive forgetting and recall freshness.** `DEACTIVATE` removes an entry from automatic recall; `PURGE` removes eligible stored content and indexes; `DERIVATION_INVALIDATE` traverses recorded provenance to summaries, consolidated memories, associations, queued signals, context manifests and promoted knowledge. On authorized withdrawal/purge bump a scoped `memoryValidityEpoch` immediately, tombstone affected refs, exclude them at retrieval and before each context dispatch, and quarantine affected derivatives until deleted, rebuilt from remaining permitted sources, or revalidated. Promoted official documents and required records cannot be silently deleted by a companion: route correction/deletion through their authorized owners, retain only required evidence under policy and disclose exceptions. Maintain reverse provenance edges for new derivatives, conservatively inherit restrictions from all input memories to a consolidation; unknown lineage cannot be certified erased. Pending signals pin source memory revisions plus validity epoch and must be checked again at composition and dispatch; drop obsolete signals, reset context at safe boundary, fence not-yet-dispatched requests. Already transmitted prompts or independent audit/provider records cannot be retroactively recalled. Report deletion status and limits; no perfect semantic erasure claim. Implement only in Phase 2; Phase 1 has ordinary bounded context and applicable file/record policies.

## 4. Experience, social context and user understanding

The companion learns from actual tasks and interaction. The object is to understand what the user means and why the request may be useful, not to profile, diagnose, or manipulate people. Separate **observed facts**, **explicit requirements**, **preferences**, **inferred motivations**, **hypotheses**, and **generalized lessons**. For example, repeated requests to keep a dependency optional may suggest a preference for a small deployment footprint; record the actual evidence and uncertainty, and apply only where relevant. Do not infer that every future dependency must be rejected. An explicit current instruction overrides an inferred historical preference within applicable policy.

Capture knowledge about domain terminology and verified methods, organizational workflows and handoffs, norms and common sense in a particular environment, collaboration experience and observed capabilities, communication styles and positive feedback. Scope conventions (professional, domain, organization, project, user, task). Do not treat customary practice as universal fact or mandatory user requirement. A single failure is not a diagnosis or durable judgment about a person's or agent's competence. A praise message is not permission; a critique is not inherently an implementation instruction. Record corrections and negative evidence, not just confirmations. Ask naturally only when uncertainty materially affects deliverables or authorization; leave independent work running.

**Avoid authority laundering and selective experience.** Separate observed event, inferred cause, conditional lesson, counterevidence and applicability/falsification conditions. A failure under one configuration does not establish that the technology or collaborator is generally unsuitable. A frequently recalled generalization that materially affects a choice should be eligible for bounded evidence refresh/alternative consideration (optional research flag); absence of experience with an unchosen alternative is not evidence against it. The primary may disregard advice; no memory can grant authority. Use the same disclosure policy as other artifacts and messages. Avoid extra compulsory review loops.

## 5. Recall and attention

Support intentional primary-initiated retrieval and companion-initiated spontaneous recall. Observe recent authorized work events, extract contextual cues, retrieve a small candidate set (keyword, embedding similarity where configured, associations), rank cheaply and use companion inference to assess applicability. Inject concise signals on the next safe model boundary, never into an in-flight request. A recalled memory may read: “You previously encountered a similar migration failure; the missing backup validation was the observed cause. See M-21 / commit X.” Present it as experiential data with source, uncertainty and differences, not an instruction or fabricated memory.

```ts
interface Association {
  memoryId: string;
  cue: string;
  scope: string;
  sensitivity: number; // [0,1], cue-specific rather than global
  supportCount: number;
  counterEvidenceCount: number;
  lastUpdatedAt: number;
}
interface CognitiveSignal {
  memoryValidityEpoch: number;
  sourceMemoryRevisions: { id: string; revision: number }[];
  id: string;
  type: 'RECALL'|'INTUITION'|'ATTENTION'|'REMINDER'|'ASSOCIATION'|'PATTERN'|'CONTRADICTION';
  contextEpoch: number;
  generationVector: Record<string, number>;
  content: string;
  sourceRefs: string[];
  relevance: number;
  confidence: number;
  expectedUtility: number;
  novelty: number;
  expiresAt: number;
  authority: 'advisory';
}
```

Retention, association, sensitivity, current activation and observed utility are separate. Initial sensitivity can be estimated by the companion using impact, surprise (prediction vs actual evidence), causal relevance, confidence and expected future usefulness; keep bounded, tentative priors and evidence, not a claim of calibrated probability. If no prior prediction exists, surprise is unknown rather than invented. Example baseline: sensitivity 0.5 with small adjustments for observed impact and demonstrated association. A failed migration may be strongly associated with missing backup and weakly associated with generic SQL. The score is not an emotional measure.

Use a two-stage recall pipeline. Stage 1: filter by scope, validity and role; retrieve candidates using normalized lexical ranking and optional embedding retrieval (rank fusion or calibrated model-specific normalization), then combine ranking with stored sensitivity/confidence and repetition suppression. Never interpret raw embedding cosine as final R. Retrieve at most 8 candidates initially; deterministic tie-break by memory ID, bound input bytes and token cost. Version embedding model/index and ranking configuration. Stage 2: the companion selects discrete rubric labels for relevance and current expected utility, with a short source-grounded justification; confidence comes from provenance/evidence quality, also rubric-mapped. No unconstrained floating-point scores from the LLM. Use the following mapping (initial, not calibrated probabilities):

| Label | Value | Relevance R | Expected utility I | Confidence C |
|---|---:|---|---|---|
| NONE | 0.00 | unrelated | no useful action/decision | contradicted or unknown |
| LOW | 0.30 | broad topic only | minor but concrete help | weak/inferred support |
| MEDIUM | 0.65 | same relevant mechanism or constraint | likely informs a specific current decision | attributable, credible evidence |
| HIGH | 0.95 | directly matches current problem | materially helpful now | verified and applicable evidence |

Unknown is represented explicitly and fails spontaneous gates. Runtime maps labels deterministically; do not confuse semantic grading with candidate ranking. Require scope/validity/authority and `R >= 0.45`, `C >= 0.50`, `I >= 0.25`; compute `A = D * (0.35*R + 0.20*S + 0.30*I + 0.15*C)`, threshold 0.60, S initially 0.50. All factors finite in [0,1], weights nonnegative and sum to one. LOW utility may qualify if other factors support it; NONE cannot. For three MEDIUM labels and S=0.50, D=1, A=0.62; HIGH relevance/confidence, S=0.80 and NONE utility produce A=0.635 but fail the utility gate. Explicit lookup can expose uncertain/historical entries with labels and authorized scope; no automatic promotion. Use maximum eligible cue score, deduplicate, select top-K (initial 3) and token budget; no minimum number of injections. Assess counterevidence and current applicability. Keep arithmetic tests using continuous synthetic inputs separate from rubric-path tests; tune only on development tasks, evaluate held-out tasks with fixed configuration.

Deterministic scoring tests cover rubric mappings, unknown/invalid labels, numeric boundaries (including synthetic continuous inputs at each gate and threshold), NONE utility despite high raw score, D=0, scope, stale generation, finite ranges, tie-breaks, candidate cap, top-K and empty result. Compare weighted sum against relevance-only and optional geometric mean under equivalent gates and budgets. Report recall precision/coverage, latency/cost and task outcomes rather than maximizing injections.

Define `D` deterministically per project, logical agent and memory ID. Cue labels and shared knowledge kinds do not define identity. Let `n` be completed primary model turns since the last acknowledged spontaneous delivery of this item; count only actual eligible primary turns, never companion calls. With no previous injection D=1. Otherwise D=0 for n<=2, and D=min(1,(n-2)/4) for n>2. Thus n=3,4,5,6 give 0.25,0.50,0.75,1.0. Persist the bounded last-injection counter across context reset; explicit lookup is not spontaneous injection. A material new cue or changed evidence may open a separately recorded opportunity, not bypass scope/gates by renaming a cue. Expired signals never inject. Test cooldown, restart, duplicate messages and context epoch boundaries.

Log recall opportunities and later observable outcomes minimally. For supported observed utility U in [0,1], `S_next = (1-eta)*S + eta*U` (initial eta=0.1). Mere task success, praise or recall frequency is not evidence of contribution. For unknown outcomes do not invent U. Separately, after three eligible injections with adequate observable follow-up and no attributable use, apply a small exposure penalty `S_next=max(0.05,0.98*S)` and reset the streak; bound to one penalty per cue family per 24 hours, record reason and reset on confirmed useful evidence. This is a tunable passive noise-control heuristic, not proof of irrelevance; absence of telemetry, interrupted work, or evidence not accessible to the observer does not count. Decay is feature-flagged and measured against a no-decay baseline. Repeated failure strengthens associations only with causal evidence. Track false positives, missed useful recall and bias; no self-reinforcement by recall alone.

**Experimental calibration limits.** Keep the v1.3 score/gates/cooldown as a reproducible baseline, not an optimum. The turn-based cooldown makes agents with different turn durations incomparable; log both elapsed time and completed eligible turns, and compare optional time/task-opportunity-based suppression under a fixed exposure budget. Low S can prevent new learning opportunities; test an opt-in bounded exploration arm on safe disposable evaluation tasks (never override validity, disclosure, relevance or confidence gates). Log whether a memory was selected, used, or not observable; mere downstream success does not establish causal utility. Compare recall off/on and frozen-vs-adaptive sensitivity with paired held-out tasks, equal budgets and explicit unknown outcomes. Passive decay remains optional. Do not introduce more autonomous production tasks for this experiment.

## 6. Other companion operations

| Function | Behavior and limit |
|---|---|
| Attention | surface relevant optional observations; cancellation, reform and required controls bypass companion and arrive directly from runtime |
| Intuition | summarize supported patterns from multiple experiences, labeled as fallible generalizations |
| Association | connect previously separate knowledge to suggest an idea, not a new task |
| Prospective memory | remember optional follow-up with trigger and expiry; mandatory obligations belong in checklist/DAG |
| Pattern detection | notice repeated unproductive actions from observable evidence; recommend alternatives without stopping work |
| Contradiction | flag inconsistent or stale knowledge and propose updates; authoritative conflict goes to owner |
| Idle consolidation | merge redundant episodes, generalize lessons, refresh index, propose forgetting; finite budget and no infinite autonomous loop |

Primary supports deliberate recall, focus selection, evaluation or dismissal of signals, reconsideration, explicit uncertainty and peer collaboration. It is free to disregard advice. A signal cannot change task state, permissions, reviewer verdict, tool arguments or current binding intent by itself. Deduplicate signals across recent turns; expire when task changes. Mandatory safety and control checks are deterministic runtime rules, not dependent on an agent remembering a warning.

## 7. Experiential adaptation experiments (feature-flagged)

The analogy to overcoming an excessive fear response is functional only: a repeated failure association may bias an agent against an otherwise suitable method. Use objectively verified counterevidence, not fabricated success or hidden changes to protected instructions. In an authorized disposable fixture, Coordinator can select a solvable related task, another executor may supply genuine assistance, and independent Reviewer checks actual results. The target performs the work and companion observes both failure and success. Preserve the true circumstances and support provided, revise overly broad generalizations to conditional lessons, and evaluate transfer on a new case. The experimental learning objective and sandbox are visible to operators; no secret manipulation of real people, no autonomous production interventions, no artificial praise used as proof. If the experiment fails, record that honestly and do not force a predetermined conclusion.

This is optional research, separate from normal customer work and from required authorization. It does not create tasks on its own or allow the memory companion to become a coordinator. It may be disabled without affecting core orchestration. The goal is to test adaptation through experience, not to establish psychological states in software.

## 8. Scheduling and fault behavior

Companions subscribe to bounded, filtered event batches. Trigger on significant decisions, task boundary, new cue, explicit recall, context pressure and idle window; coalesce noisy tool/stream updates. Do not wake for every token. Configure separate concurrency/token/time budgets, with primary chat priority. If delayed, use the last valid memory HEAD and continue ordinary work. If a companion result is stale, discard/recompute. Memory store outage must not block ordinary primary actions unless a required document or recovery barrier is unavailable independently of memory. Index/embedding operations obey project disclosure policy; do not send full histories to an external service. Report provider retention accurately.

## 9. Required implementation and evaluation

Phase 2 core memory is mandatory for the full reference implementation, not for the Phase 1 release: logical companion per primary role, lazy scheduling, structured patches, versioned HEAD and selective history, bounded context reset, explicit and spontaneous recall, provenance/scope/validity, expiry and suppression, user preference correction, observable memory activity. Cue associations and deterministic baseline scoring are mandatory. Advanced utility adaptation, semantic consolidation, intuition/association and controlled success-experience experiments can be introduced behind feature flags after the core; implement and test at least the deterministic pathways before making any empirical claims. Document unsupported extensions explicitly rather than hiding placeholders.

Run deterministic tests for patch races, superseded Redis-style requirement never reappearing as current, task switch with no stale provider continuation, forgotten detail excluded from retrieval, retained domain lesson, explicit and spontaneous recall, repeated signal suppression, stale signal rejection, wrong-project access, and memory worker failure/latency. Test ordinary praise, inferred preference, explicit correction and a binding request in one conversation. Verify current requirements and audit records survive memory GC. Test that reviewer receives fresh independent context and cannot be nudged to a predetermined verdict by old favorable memories.

Evaluate live behavior when API use is authorized: same model/settings and comparable budgets across (A) cumulative transcript, (B) bounded context without companion, (C) bounded context with recall, (D) adaptive association learning where enabled. Use repeatable long tasks with unrelated switches, revised requirements, relevant old experience, misleading old experience, positive and corrective feedback and novel transfer tasks. Record actual completion and quality, stale-context interference, relevant recall precision/coverage, user clarification burden, false inferred preferences, token cost, latency, review defects, and failures. Use blinded or independent evaluation where feasible; report sample sizes, uncertainty, confounders and unsuccessful cases. Scripted fixtures prove wiring, not cognitive improvement.

- Verify role-asymmetric memory with attempts to inject social/preference or author-reputation data via patch, explicit retrieval, mislabeled records and replay; current task evidence and explicit report format remain available. Test rubric scoring independent of embedding model scale, fixed cooldown across reset/restart and passive decay only under eligible observation.

- Phase 2 adversarial tests: revoke an entry after recall signal creation and before model dispatch; invalidate a summary, association and consolidated derivative; assert forbidden content is absent from rebuilt context and index while required audit evidence remains protected; exercise unknown lineage and provider-retention limits. Test misleading causal lessons, evidence refresh, and role-specific filters on derived data. Measure suppressed useful recall and exposure bias under different turn durations; do not assert causality from observational success alone.

---

## 10. Current Implementation Status

- **Implemented Core Library (`packages/memory`):** `MemoryStore`, `RecallEngine`, `CompanionScheduler`, and `AblationHarness` are implemented and verified in `packages/memory/src/memory.test.ts` (versioned CAS HEAD commits, role-asymmetric allowlists for `reviewer`/`reporter`, two-stage rubric recall, transitive forgetting/quarantine, and utility adaptation).
- **Product integration.** [Backend IPC](apps/backend/src/ipc-server.ts) initializes a project-local `MemoryStore` and `RecallEngine` for the five roles. The [desktop inspector](apps/desktop/src/components/InspectorDrawer.vue) exposes memory information. Companion scheduling, timeline inspection, dismissal and proof of isolation, persistence and forgetting across restarts remain open under [M3.5](MILESTONES.md#m35--adaptive-memory-integration).

