# Live runtime and recovery specification

[Proposal](README.md) · [Implementation](IMPLEMENTATION.md) · [Adaptive memory](ADAPTIVE_MEMORY.md)

Status: v1.3 design contract for the reference prototype; not an implementation or performance claim. The default deployment is a single supervised local Node.js backend with one live runtime writer per project and, initially, one semantic Coordinator. A database is not an actor mailbox, scheduler or message broker. This document is the normative source for runtime state, messaging, scheduling, risk gates, ownership, integration, durability and recovery. SQLite remains a suitable persistence adapter. No external broker is required.

## 1. Execution topology

```mermaid
flowchart LR
    UI[Chat and optional observation] <--> IPC[Typed IPC]
    IPC <--> P[Project actor]
    P <--> B[Live router and event bus]
    B <--> A[Role actors / mailboxes]
    B <--> M[Memory companions]
    P <--> S[Ready queue / DAG / leases / timers]
    A <--> G[Authorized tool gateway]
    P -.-> W[Bounded journal writer queue]
    W --> DB[(Journal and snapshots)]
    DB -.->|Startup recovery| P
    P <--> D[Versioned document and artifact store]
    G <--> F[Git workspaces and MCP]
```

The runtime owns authoritative **live** state. The last valid durable prefix owns recovery state. Plans and documents are authoritative at their activated immutable version, not at whichever text a model remembers. Project actors serialize domain commands; session actors serialize model turns per logical session. They exchange typed events, not arbitrary access to shared mutable objects. Implementation phase gates are defined only in [IMPLEMENTATION.md §14](IMPLEMENTATION.md#14-implementation-phases-and-delivery). The rules here define behavior when the corresponding feature is enabled. Node async I/O is sufficient; expensive synchronous Git, indexing and SQLite operations must be moved off the main runtime event loop or performed using asynchronous child processes. Do not confuse an actor with a thread or an always-running model.

| Component | Responsibilities |
|---|---|
| ProjectRuntime | live checklist, plans, current revisions, ownership, policy, ordered reducer |
| SessionRegistry | logical identity, role, mailbox, assignment/context epoch, runnable status |
| MessageRouter | recipient lookup, permissions, correlation, ordering, live delivery |
| Scheduler | dependency graph, ready queue, fair slots, waiting graph, timers, cancellation |
| EventBus | event subscriptions, observation projection, companion notifications |
| PersistenceWorker | bounded append queue, commit acknowledgement, snapshots, archive and compaction |
| RecoveryManager | load durable prefix, reconcile workspaces/effects, restore pending work |
| ContextComposer | assemble current policy, assignment, sources and bounded memory |
| IntegrationQueue | per-authoritative-ref short single-flight staging/publication; parked candidates and fair re-entry; recovered from durable intent |

## 2. Command and event semantics

```ts
type Durability = 'EPHEMERAL' | 'JOURNALED' | 'DURABLE';
interface LiveEvent {
  projectId: string;
  runtimeEpoch: string;
  eventId: string;
  liveSeq: number; // ordered within runtime epoch; includes ephemeral events
  journalSeq?: number; // contiguous for recoverable entries only
  kind: string;
  durability: Durability;
  sourceId: string; // controller-authenticated
  causationIds: string[];
  correlationId?: string;
  generationVector?: Record<string, number>;
  assignmentEpoch?: number;
  payload: unknown;
}
interface SessionEnvelope {
  id: string;
  from: string;
  to: string;
  recipientSequence: number;
  correlationId?: string;
  replyTo?: string;
  deadline?: number;
  generationVector: Record<string, number>;
  kind: string;
  payload: unknown;
}
```

Validate commands at ingress and assign sequence numbers inside the project actor. Reducers are deterministic and do not perform model calls or external effects. Validate source identity, assignment and generation, ownership, grants, budgets and document references. All ordinary delivery is directly to the recipient mailbox, followed by a runnable notification. The receiver consumes in order; urgent cancellation and revocation use a separate control path with explicit semantics. Transport acknowledgements (accepted to mailbox, processed, durable) are distinct. A pending request yields its model slot; waiting sessions are resumed by a reply, timeout or cancellation rather than polling. Deduplicate by stable event/message ID and record dispositions. Keep bounded per-recipient queues; backpressure instead of silently dropping important messages. Coalesce only explicitly lossy event types.

### 2.1 Domain lifecycle

Implement at least these state machines (names may be normalized consistently):

- Checklist: `NEW -> DOC -> PENDING -> EXEC -> VERIFY -> DONE -> ARCHIVED`. `REFORM` is reachable from active states including unreported DONE. It returns to DOC or becomes CANCELLED. A blocked or partial checklist stays active; represent blockage explicitly, not as success. Revisions after publication create a linked follow-up item.
- Milestone: `PLANNED -> READY -> ASSIGNED -> RUNNING -> HANDOFF -> VERIFYING -> SUCCEEDED`. Also support FAILED, BLOCKED, CANCELLED, SUPERSEDED and bounded retry. Separate execution attempts from milestone revision; retrying does not erase the previous attempt.
- Session: `IDLE`, `RUNNABLE`, `RUNNING`, `WAITING`, `STOPPING`, `FAILED`, `CLOSED`.

## 3. Scheduler

The coordinator is the semantic owner of requirement elaboration, planning, reform, assignment recommendations, peer escalations, feedback and corrections. Mechanical scheduling never calls a model to find runnable vertices. Keep adjacency lists, unsatisfied prerequisite counts, accepted artifact/contract versions and resource reservations in memory. Update only affected vertices on dependency or revision events. Validate DAG and resource constraints before plan activation. Assign ready work to compatible idle sessions or create one within budget; reserve conversation/review capacity so background work cannot starve the user. Use bounded fair queues and priorities; wait-for cycles escalate to the coordinator. Distinguish LLM request concurrency from long-lived tool processes and logical waiting work. A slot is released only when the associated resource is actually released.

Debounce planning for new user intent, not intake acknowledgement, cancellation, fencing, completion or peer replies. Use adaptive debounce: first complete actionable request defaults to 0–2 s (initial 1 s); a burst of messages within 3–5 s (initial 4 s) or fresh typing signal may extend the quiet window, initially to 4 s after the last activity, with a hard 15 s deadline from the first actionable request in a batch. Typing expires after 3 s without refresh and never constitutes an instruction; headless clients need no typing signal. Explicit dispatch-now and clear urgent requests bypass batching. A new request during planning causes scoped incremental reform rather than unconditional restart. Show intake and planning state immediately, not fictitious progress. All timings are tunable prototype defaults; measure send-to-first-plan latency, cancellations and batching efficiency. On binding reform, fence affected generations immediately while preserving unrelated work; see §4 for the pending mutation protocol. Timers use monotonic live clocks and recoverable wall-clock deadlines; reconcile clock changes on restart.

**Carry-forward / REANCHOR.** A generation change first fences every attempt that names the changed target, including N:M shared milestones; never accept an old token as current. Preserve checkpoint bytes, immutable HANDOFFs, unaffected target links and still-running isolated computation where safe; freeze affected writes/effects/publication. The owning Coordinator may propose `REANCHOR` with old/new target vectors, unchanged or compatible milestone contract and criteria hashes, affected dependency/artifact versions, scope/grant comparison, checkpoint/HANDOFF refs and a source-attributed impact explanation. Controller validates current graph, ownership, input refs, allowed scope and absence of unaccounted changes; independent scoped review confirms semantic compatibility (may be lightweight when contract/inputs/criteria are unchanged). Commit an explicit durable carry-forward record linking the old attempt/evidence and new milestone revision/vector; issue fresh assignment/lease and capability tokens. Resume the same logical executor from the preserved checkpoint or adopt immutable prior output after verification against current criteria. An in-flight provider/tool response with old fences remains historical; never relabel it or mutate its token. Reconcile or stop outstanding writes before regranting. If compatibility is not established, replan/reexecute only affected portions; retain unaffected milestones and target coverage. A shared milestone may drop a cancelled target if remaining obligations still match. The original review verdict remains tied to its original inputs; record new coverage, and review the exact integration candidate before publication. REANCHOR cannot waive user authorization, budget, or current-generation verification.

### 3.1 Execution tiers and independent review

Controller selects the minimum tier from validated scope, reversibility, dependency impact, uncertainty, permissions and effect classification; Coordinator may recommend a higher tier. Unclassified or materially ambiguous risk is not LOW. Project policy can raise floors, not waive required authorizations. Record the policy version, tier, reasons and exact review coverage per milestone revision. A tier is re-evaluated on scope, baseline, risk or capability change; preserve unaffected work.

**Scope discovery and escalation.** If an Executor discovers that the current grant is insufficient or a LOW eligibility condition no longer holds, it must stop the affected writes, checkpoint authorized work, and send a scoped replan request containing the discovered dependency, evidence and proposed scope. The Controller rejects out-of-scope writes independently of model behavior; it parks the affected attempt and releases its execution permit. The owning Coordinator elaborates a supplemental plan; Controller reclassifies the work (LOW → STANDARD at minimum when the original LOW eligibility fails, or HIGH_ASSURANCE when required). Review the new plan/scope under the resulting tier before issuing a new revisioned assignment and grant. Fence prior attempt tokens, retain valid checkpoints, and resume or reassign the work without treating discovery as an execution failure or consuming a failure retry. Existing review and overall budgets are not reset; genuine new requirements follow the normal lineage policy. No implicit expansion of permissions or bypass of authorization. Unrelated work continues. If the expanded scope still meets LOW, Controller may explicitly revalidate it under LOW; uncertainty is not LOW.

| Tier | Eligibility / examples | Required independent review |
|---|---|---|
| LOW | Bounded, reversible local change, e.g. typo or isolated documentation edit; no sensitive data, public contract, external effect, migration, permission or dependency change | Deterministic readiness checks; no separate PLAN/PREFLIGHT model call; lightweight RESULT against actual candidate and criteria |
| STANDARD | Ordinary feature or refactor with bounded scope and known dependencies | PLAN and PREFLIGHT; combine into one call if all pinned inputs exist and both coverages are recorded; RESULT |
| HIGH_ASSURANCE | Security/authorization, sensitive data, migration, destructive or irreversible operations, production/external effects, broad interface or uncertain blast radius | Separate PLAN, PREFLIGHT and RESULT; appropriate specialized tests, explicit authorizations where required, no automatic downgrade |

Every writing change still needs an independent RESULT on the exact candidate to be integrated; LOW may batch compatible edits in a single review. A planning-only deliverable requires PLAN review and cannot grant implementation rights. Controller enforces readiness, tool scope, generation and ownership fences in every tier. A review is not authorization for an external effect. No separate LLM round-trip is required merely to relay an accepted report or execute deterministic routing. In LOW, Reporter can format a validated evidence record deterministically and Conversation can publish it directly; keep logical role and provenance separate. Significant intermediate reports and user feedback remain available in every tier. Limit calls by tokens/time/concurrency; do not wake every companion for routine events.

Review requests pin criteria, phase coverage, author/reviewer identity, graph/assignment/generation/ownership revisions, capability grants, artifact hashes and exact Git base/candidate. PLAN examines requirements/graph; PREFLIGHT examines concrete scope, baseline, dependencies and grants; RESULT examines actual output, integration and evidence. Record PASS/PARTIAL/FAIL/STALE/BLOCKED and findings as DEFECT/RISK/SUGGESTION/POSITIVE/QUESTION with evidence, severity and blocking rationale. A reviewer must be independent of the author. Optional suggestions and positive observations do not block. Re-review only affected scope on material changes; never carry a verdict onto a changed candidate without verification.

Bound contest/rework by default to **two additional rounds** after the initial verdict, maximum three rounds per stable work-attempt group and review phase (combined PLAN/PREFLIGHT is one coverage round). Also cap the group's aggregate corrective/contest rounds at two across phases; initial required phase reviews are not corrective rounds. A group is the same delegated objective and its derived revisions, repairs, integration/rebase descendants and reassigned attempts, not an individual finding ID. A new defect caused by a fix consumes the same budget; changing an issue ID, milestone name, reviewer, tier, or generation via REANCHOR does not reset it. Count dispatched corrective/re-review calls, including stale retries; independently bound total calls/time/tokens and integration retries. Only a substantively new user objective can create a distinct group, with recorded provenance; a Controller-approved bounded continuation on genuinely new evidence must be explicit and respect project budgets. At exhaustion, stop affected work, report evidence and viable alternatives, and ask the user only for a decision they actually need to make. Otherwise report a technical blocker or partial result. A user decision cannot turn failed evidence into PASS or bypass policy.

### 3.2 Coordinator ownership and transfer

The coordinator that elaborates a checklist owns its semantic lifecycle, not necessarily an ever-growing provider context. Start with one logical Coordinator per project. Without the live transfer/split feature, all scopes remain with that logical owner; provider context resets and crash recovery reconstruct the same owner from its manifest. On owner recovery, increment its ownership epoch and reject old control/result tokens; context refresh alone need not change ownership epoch, but must fence stale context/assignment commands. Reconcile or reissue affected attempts with current fences; do not transfer live scopes or require a second coordinator. With the live transfer/split feature enabled, own each active checklist/graph scope explicitly; shared milestones have one accountable owner and versioned cross-scope dependencies. Keep a compact pinned ownership manifest: current intent, graph, decisions, reviews, pending requests, budgets and evidence. First rebuild the owner's context or batch/prioritize messages; do not transfer solely because a provider context is reset.

When live transfer/split is enabled (see implementation phase gate), consider transfer on unrecoverable session failure, persistent budget/context pressure despite reset, sustained queue lag or inability to cover the scope; consider split when independently deliverable workstreams have clear contracts, low coupling and repeated contention. Example configurable triggers: owner queue oldest actionable message exceeds 60 s over three measurement windows, or mandatory context exceeds 80% of usable budget twice after compaction. These are diagnostic triggers, not validated constants; controller records measurements and coordinator recommends scope changes. A single owner remains accountable per scope. Cross-stream contracts have explicit owners; the parent coordinates shared interfaces and cannot silently issue conflicting assignments to child scopes. Never partition a coupled graph merely to meet a queue target.

Live transfer/split protocol (when enabled): prepare a versioned handoff of requirements, active graph, generation vector, decisions, grants, review dispositions, pending peer requests, worktrees and unresolved items; validate scope partition/DAG and successor eligibility; establish a scoped temporary fence; successor acknowledges the manifest; atomically commit new ownership mapping and increment affected ownership epochs, route pending messages once by stable IDs, then release the fence. Retain previous owner history and record reason. If handoff fails before commit, keep or recover the old owner; after commit recover the successor. Active executor attempts continue only with an explicit controller rebind to new ownership and valid generations/leases; otherwise checkpoint and reassign. Old owner control proposals and old result tokens cannot mutate current state. Unrelated scopes continue. Neither Conversation nor a companion takes ownership implicitly. Test crash at every ownership boundary and split/transfer while peer requests are pending.

### 3.3 Git integration and conflict resolution

Controller is the only publisher to the managed authoritative integration ref. A deterministic integration service may stage fast-forward or clean merges in an isolated candidate worktree; it never makes semantic choices, resolves conflicts by choosing ours/theirs, or edits user worktrees. A clean textual merge is not proof of semantic correctness. Pin candidate base, exact input commits, dependency contracts, generation vector, ownership and leases. Run required checks and independent RESULT review against the exact candidate commit before publication.

**Single-flight integration queue with yield/re-entry.** Controller maintains an in-memory queue per managed repository identity and authoritative target ref. Enqueue dependency-ready, current requests with stable IDs, pinned source commits and durable/recoverable intent. Order eligible requests by enqueue sequence with bounded priority aging. A short per-ref reservation covers deterministic HEAD read, staging, bounded mechanical checks, or final CAS publication; at most one such reservation per ref. Release it before any LLM call, human wait, long test, or asynchronous conflict resolution. Independent refs and executor worktrees progress concurrently.

Use explicit states `QUEUED`, `STAGING`, `PARKED_RESOLUTION`, `PARKED_REVIEW`, `READY_TO_PUBLISH`, `PUBLISHING`, `PUBLISHED`, `BLOCKED`, `SUPERSEDED`. Park immutable candidate/base hashes and outstanding work refs, release model permits when waiting, and let other eligible entries stage/publish. A ready candidate re-enters with its original logical request ID and a fresh fair ticket; age/retry budget is retained. On re-entry read current HEAD: if unchanged and all fences/criteria/evidence remain current, reuse exact candidate and verdict; otherwise stage/rebase against current HEAD and obtain fresh required coverage. Do not restart review merely because a reservation was yielded. No publication while dependencies or required reviews remain unresolved. Bound parking time, retries, candidate count and review budgets. A repeatedly displaced candidate receives priority for its next bounded attempt, not an indefinite lock; report sustained contention as a scoped blocker. This trades possible bounded re-review for progress during slow candidates, not a guarantee of zero re-review. Cancellation/reform fences queued, parked and active requests. Recovery reconciles an in-flight publication before reopening its ref queue; deduplicate by stable request/publication IDs. Never hold a global or per-ref lock while awaiting an LLM or human.

A parked request owns only its candidate worktree and evidence, not the target ref. The controller can prioritize unrelated ready work and must preserve dependency order. Short reservation expiry or release cannot confer publication authority; only the current reservation holder with exact current fences and verified inputs may attempt CAS.

If Git reports a conflict, or tests/Reviewer identify a semantic conflict even after a clean merge, notify the owning Coordinator. Coordinator creates a scoped **INTEGRATION/REBASE milestone** with conflicting inputs, current base, intended semantics, criteria and authorized write scope; assign an Executor (a dedicated integrator or eligible existing worker) to a temporary candidate branch/worktree. This Executor can edit and commit conflict resolutions only inside that candidate, including necessary tests or coordination with original workers. It cannot publish the authoritative ref or change binding intent. Coordinator resolves delegated semantic questions or asks Conversation to clarify genuinely ambiguous intent. Reviewer remains read/test-only and independent of the candidate author. Reporter consumes evidence, not code edits.

The integration Executor submits HANDOFF with both source histories, resolution diff, candidate hash, actual test evidence and any remaining conflict. Independent RESULT review checks combined behavior and contracts, not just individual diffs. Controller validates current ownership/generation/lease, review coverage and exact candidate and uses compare-and-swap (e.g. Git update-ref with expected old object ID) to publish. A moved integration head (including an internal publication while this candidate was parked) requires rebuilding/rebasing the candidate and reviewing changed evidence; never reuse a PASS for a different commit. Bound retries under §3.1 and overall attempt budget. No forced merge, reset, stash, or remote push to user worktree. Record durable integration intent before publication and result afterward; on crash reconcile actual ref and candidate evidence before retry. Keep conflicting artifacts for inspection, report blockers truthfully and continue unrelated work.

## 4. Durability policy

| Class | Examples | Contract |
|---|---|---|
| EPHEMERAL | token deltas, heartbeat, transient progress, UI focus | no recovery guarantee; not a causal prerequisite of durable state |
| JOURNALED | ordinary peer questions/replies, nonbinding observations, recoverable execution transitions | live delivery immediately; asynchronous persistence; crash may lose unflushed tail |
| DURABLE | accepted user input, binding intent or plan activation, ownership/fencing, accepted HANDOFF/review, artifact integration intent and outcome, final publication, authorization/effect intent | acknowledge/activate only after commit of causal prerequisites |

A user prompt may appear immediately as an optimistic UI message, but receipt is confirmed only once durable. Do not dispatch actionable work based on unconfirmed input. A committed checklist change can be sent to the coordinator immediately after its barrier. A normal peer answer can be used provisionally, but acceptance of a plan or effect depending on it requires the answer or an equivalent immutable evidence record to be durable. Preserve referenced artifact bytes before committing their reference. A volatile event must never be the sole evidence for an externally visible durable commitment.

Journal writer receives immutable records in journal sequence order and acknowledges the highest **contiguous** committed sequence. Assign journal sequence only on admission to the recoverable queue, not to ephemeral or not-yet-admitted work. Use a bounded byte/event backlog, reserved admission capacity for durable/control work, per-source throttling for journaled traffic, bounded batch size and age, and flush-on-DURABLE (initial batch target 64 records or 20 ms, configurable; a durable arrival wakes the writer immediately). Preserve causal and contiguous sequence order: never move a durable record ahead of already numbered prerequisites or acknowledge gaps. A durable barrier may still wait on a current SQLite transaction and prior records; measure p50/p95/p99 latency and queue age, rather than promise a hard deadline. Keep synchronous disk/SQLite operations in a persistence worker. A low-priority producer cannot consume reserved capacity; backpressure it before sequence allocation, coalesce only explicitly lossy events. Do not block the project actor while awaiting storage.

**Two-phase durable reducer.** For a binding mutation, validate against current committed domain revision and stage an immutable command/result (with base versions, causal refs, mutation ID and scope). Install an in-memory `pendingMutations` record and temporary `scopeFence`; do not mutate the authoritative live domain fields for that command yet. Speculative JOURNALED activity is separately identified and cannot satisfy a durable commitment without its causal prefix. Serialize conflicting pending mutations and freeze affected publication/new effects before submitting; unrelated scopes remain runnable. Revalidate staged preconditions before assigning the journal sequence and submitting its final transition record. Once admitted, the commit decision is irrevocable for that record: competing commands touching that scope queue behind it, urgent revocation blocks tool use immediately but any durable superseding mutation is ordered after it. On contiguous commit ACK, apply the exact committed transition once using the deterministic reducer, then remove/advance its pending fence, publish acknowledgement and activate consequences. ACK-time checks assert expected ordering and reserved base; they do not turn an already committed event into an unrecorded rejection. If an invariant fails, stop the affected runtime and recover from the journal; do not silently roll back committed data. If a write fails before a known commit, keep the fence and retry/reconcile the same mutation ID; on unknown commit outcome query/recover the committed prefix before clearing it. Only a definitively uncommitted rejected mutation may discard staging and release its temporary fence (subject to other revocations). Recovery replays the same committed transitions even if ACK was lost. Ephemeral pending fences are reconstructed from admitted committed records or abandoned unconfirmed work on restart; do not dispatch based on unconfirmed user input. Keep commit ACKs, transport receipts and actual external effect results distinct.

At high watermark stop accepting recoverable work or apply backpressure; reserve control capacity for shutdown/cancellation. When storage fails, pause affected durability-dependent operations and report failure. Ordinary safe speculative computation may continue only within bounded memory and without durable promises. Never discard a required event to preserve responsiveness.

Snapshot a consistent projection at a known durable journal sequence; never label a snapshot of a speculative live tail as durable. Use an immutable reducer projection or barrier-aligned copy. Store schema version, checksum, journal offset and all recovery refs. Atomic publication of snapshot metadata follows durable snapshot bytes. Compact only after verifying snapshot and retaining references required by policy. Separate live sequence from journal sequence so ephemeral gaps do not break replay. Track queue depth, commit lag, durable watermark and recovery point objective. No zero-loss claim for asynchronous events.

## 5. Recovery and external effects

1. Acquire the project ownership lock; never have two live writers. Create a new runtime epoch and fence previous attempts.
2. Validate latest snapshot and replay its contiguous journal tail through the pure reducer. Reject corruption or gaps; fall back to an earlier valid snapshot or report a blocker.
3. Reconstruct pending durable mailboxes and request dispositions, coordinator ownership, checklist generations, DAG and active assignments. Restore current context from document and memory checkpoints, not entire chat histories.
4. Inspect Git worktrees, integration intents, artifact hashes and external operation records. Reclaim expired leases only after reconciling running subprocesses. Do not blindly reissue a model/tool call during replay.
5. For an incomplete external action with unknown outcome, query the external system if authorized; otherwise mark uncertain and escalate. An idempotency key is useful only if the target honors it. A database transaction cannot atomically commit a remote effect or arbitrary filesystem change.
6. Rebuild queues and timers; reassign only eligible current work. Send a fresh state projection to clients and resume live event delivery.

For final reporting, commit the report, chat linkage, publication key and checklist archival as one durable domain transition; render via live event and recover idempotently. Historical reports remain inspectable but cannot satisfy a newer generation. The same protocol applies to cancellation, required review decisions and integration acceptance. Durable database tables may index history, but no actor polls them to drive execution.

## 6. Context and observation

Desktop clients subscribe via typed authenticated IPC. Use snapshot plus cursor and a bounded recent-event ring. On a reconnect or epoch change, send a new projection if a cursor is missing; archive retrieval is explicit. Show separate session timelines for observable messages, tool activity, decisions, summaries, review and Git changes, never hidden reasoning. Main chat remains usable regardless of executor activity. The user can attach feedback to a precise artifact/report version or use ordinary chat. Redact secrets before recording or streaming. Memory companions subscribe to authorized event subsets asynchronously and cannot consume the sole copy of a control event.

## 7. Required tests and measures

Use deterministic fake clock/provider, real SQLite, real disposable Git fixtures and fault injection. Phase 1 verifies core fences, basic journal replay, conflict/review behavior and single-owner recovery; live ownership transfer/split, full compaction and extended fault matrix follow the implementation phase gates. Tests must assert behavior rather than simply existence of classes.

- Pause persistence: ordinary question/reply, unrelated runnable dispatch and UI events continue within the buffer; durable acknowledgements wait. Fill queue and verify safe backpressure.
- Crash before enqueue, after live delivery, before/after journal commit, before/after snapshot and publication. Recover only committed obligations, no duplicate visible final report, no unsafe automatic effect retry.
- Correlated question across two active actors with one available slot; release slot on waiting, resume on reply, timeout/cycle/cancellation. Fairness under memory-companion load.
- Reform while a turn, memory patch and result integration are in flight; reject stale commits; unrelated work continues. Test pending-durability fences.
- Renderer disconnect/reconnect and epoch change; ordered events or snapshot fallback, no DB polling. Show ordinary chat remains responsive under journal delay and slow tools.
- Measure queue lag, in-memory delivery latency, scheduler reaction latency, durable ack latency, maximum memory, lost unflushed events in crash tests and recovery duration. Report environment and actual numbers. Do not claim hard real-time guarantees: model/network latency and Node scheduling remain variable.

- Integration: create real textual conflict and a clean merge with failing combined behavior; require integration assignment, independent review of resolved candidate, CAS publication, changed-head rejection, crash reconciliation and unchanged user worktree. Finish three or four parallel executors targeting the same ref; assert at most one short reservation, latest-HEAD staging, fair yield/re-entry during slow resolution/review, reuse of exact unchanged evidence and bounded re-review on moved HEAD. Inject external HEAD movement, cancellation/reform of queued and active entries, duplicate enqueue, crash/reopen, and a blocked head request; assert stale candidate rejection, no duplicate publication, progress of unrelated eligible entries and independent queues for distinct target refs.
- Tier policy: typo uses LOW with no PLAN/PREFLIGHT model calls; STANDARD combines coverage where possible; high-risk change cannot downgrade; stale verdict and missing authorization fail; persistent disagreement reaches the recorded cap and scoped escalation. Also start a LOW edit that discovers a public contract or dependency change: reject unauthorized writes, checkpoint, yield, promote to STANDARD (or HIGH_ASSURANCE when appropriate), review supplemental scope, issue fresh fenced grant, and resume without resetting budgets or consuming a failure retry. Unrelated tasks continue. Measure actual calls and tokens per tier.
- Ownership core: single logical owner, context reset without transfer, crash/reopen with bumped ownership epoch, stale owner/attempt rejection and pending mailbox recovery. Live transfer/split tests (when enabled): transfer and split live scopes with shared dependencies, pending messages and active leases; reject former-owner proposals, preserve unrelated work, recover committed mapping and deduplicate mailbox delivery.

- Flood JOURNALED traffic and inject slow commits: assert bounded backlog, reserved control admission, flush-on-DURABLE, contiguous ACKs, immediate temporary fences, unrelated actor progress, and report durable tail latency. Crash before/after commit and before ACK application; compare recovered and acknowledged projections; inject unknown commit outcome and competing REFORM. No committed mutation may be silently rejected at ACK.
- N:M REANCHOR: change one target without changing the shared milestone's contract; preserve checkpoint and unaffected coverage, confirm compatibility, issue fresh tokens, reject delayed old results, and verify new-vector coverage. Contrast with a material contract change that requires rework; test crash and cancellation during carry-forward.
- Review budget: alternate F1/F2 regressions, rename/reassign/reanchor and exercise multiple phases; derived corrections share the group cap and cannot create a new budget.
- Adaptive debounce: fake-clock isolated complete request, typing expiry, message burst, urgent bypass, hard deadline and headless mode.
- Integration fairness: park head for slow conflict resolution and separately for slow RESULT; publish independent ready entry, re-enter parked candidate, invalidate moved-base verdict, bound retry/aging, and preserve dependency ordering.
