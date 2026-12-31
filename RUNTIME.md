# Live runtime and recovery specification

[Proposal](README.md) · [Implementation](IMPLEMENTATION.md) · [Adaptive memory](ADAPTIVE_MEMORY.md)

Status: final design contract for the reference prototype; not an implementation or performance claim. The default deployment is a single supervised local Node.js backend with one live owner per project. A database is not an actor mailbox, scheduler or message broker. SQLite remains a suitable persistence adapter. No external broker is required.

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

The runtime owns authoritative **live** state. The last valid durable prefix owns recovery state. Plans and documents are authoritative at their activated immutable version, not at whichever text a model remembers. Project actors serialize domain commands; session actors serialize model turns per logical session. They exchange typed events, not arbitrary access to shared mutable objects. Node async I/O is sufficient; expensive synchronous Git, indexing and SQLite operations must be moved off the main runtime event loop or performed using asynchronous child processes. Do not confuse an actor with a thread or an always-running model.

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

## 3. Scheduler

The coordinator is the semantic owner of requirement elaboration, planning, reform, assignment recommendations, peer escalations, feedback and corrections. Mechanical scheduling never calls a model to find runnable vertices. Keep adjacency lists, unsatisfied prerequisite counts, accepted artifact/contract versions and resource reservations in memory. Update only affected vertices on dependency or revision events. Validate DAG and resource constraints before plan activation. Assign ready work to compatible idle sessions or create one within budget; reserve conversation/review capacity so background work cannot starve the user. Use bounded fair queues and priorities; wait-for cycles escalate to the coordinator. Distinguish LLM request concurrency from long-lived tool processes and logical waiting work. A slot is released only when the associated resource is actually released.

Debounce planning for new user intent, not cancellation, fencing, completion or peer replies. Default quiet period 10s and maximum batching 60s are adjustable examples. On binding reform, fence affected generations immediately while preserving unrelated work. A pending durable mutation establishes a temporary affected-scope fence until the commit succeeds or the mutation is rejected. Late work can be retained as historical evidence, never silently accepted as current. Timers use monotonic live clocks and recoverable wall-clock deadlines; clock changes and expiry are reconciled on restart.

## 4. Durability policy

| Class | Examples | Contract |
|---|---|---|
| EPHEMERAL | token deltas, heartbeat, transient progress, UI focus | no recovery guarantee; not a causal prerequisite of durable state |
| JOURNALED | ordinary peer questions/replies, nonbinding observations, recoverable execution transitions | live delivery immediately; asynchronous persistence; crash may lose unflushed tail |
| DURABLE | accepted user input, binding intent or plan activation, ownership/fencing, accepted HANDOFF/review, artifact integration intent and outcome, final publication, authorization/effect intent | acknowledge/activate only after commit of causal prerequisites |

A user prompt may appear immediately as an optimistic UI message, but receipt is confirmed only once durable. Do not dispatch actionable work based on unconfirmed input. A committed checklist change can be sent to the coordinator immediately after its barrier. A normal peer answer can be used provisionally, but acceptance of a plan or effect depending on it requires the answer or an equivalent immutable evidence record to be durable. Preserve referenced artifact bytes before committing their reference. A volatile event must never be the sole evidence for an externally visible durable commitment.

Journal writer receives immutable records in order, batches SQLite transactions, acknowledges the highest **contiguous** committed journal sequence (not highest live sequence). A barrier waits for all causal records and the transition event in a committed batch; do not block the actor loop while waiting. Revalidate generations/ownership before submitting a pending transition; serialize conflicting durable commands. When storage fails, pause affected durability-dependent operations and communicate the failure. Ordinary safe speculative computation may continue only within bounded memory and without new durable promises. At high watermark stop accepting recoverable work or apply backpressure; reserve bounded control capacity for shutdown/cancellation. Never discard a required event to preserve responsiveness.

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

Use deterministic fake clock/provider, real SQLite, real disposable Git fixtures and fault injection. Tests must assert behavior rather than simply existence of classes.

- Pause persistence: ordinary question/reply, unrelated runnable dispatch and UI events continue within the buffer; durable acknowledgements wait. Fill queue and verify safe backpressure.
- Crash before enqueue, after live delivery, before/after journal commit, before/after snapshot and publication. Recover only committed obligations, no duplicate visible final report, no unsafe automatic effect retry.
- Correlated question across two active actors with one available slot; release slot on waiting, resume on reply, timeout/cycle/cancellation. Fairness under memory-companion load.
- Reform while a turn, memory patch and result integration are in flight; reject stale commits; unrelated work continues. Test pending-durability fences.
- Renderer disconnect/reconnect and epoch change; ordered events or snapshot fallback, no DB polling. Show ordinary chat remains responsive under journal delay and slow tools.
- Measure queue lag, in-memory delivery latency, scheduler reaction latency, durable ack latency, maximum memory, lost unflushed events in crash tests and recovery duration. Report environment and actual numbers. Do not claim hard real-time guarantees: model/network latency and Node scheduling remain variable.
