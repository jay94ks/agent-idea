# Implementation brief for Codex

**Reference implementation of conversation-driven, revision-aware agent orchestration**

> Audience: Codex or another autonomous coding agent working in this repository. Read [the design proposal](README.md), this brief, [live runtime](RUNTIME.md), [adaptive memory](ADAPTIVE_MEMORY.md), and [role prompt templates](ROLE_PROMPTS.md) before editing. This document is an implementation contract for a working prototype, not a description of Codex internals. The application must use the public OpenAI API; do not depend on undocumented ChatGPT/Codex endpoints or a ChatGPT subscription for API access.

## 1. Assignment

Build a runnable, local-first Windows desktop application demonstrating the proposal end to end. Implement the actual runtime, model integration, scheduling, inter-session communication, MCP and skill discovery, workspace tools, independent verification, and graphical interface. Do not substitute a UI mock, a single chat loop, a fixed scripted workflow, or a collection of placeholder classes for the runtime.

Implement project creation, import, progressive familiarization and resumption as specified in section 11.1, using the same runtime and role sessions. The primary interaction must be a continuously usable conversation: the user can add, change, or withdraw requirements, inspect intermediate reports and provide review feedback while independent executor sessions are already working. The conversation session maintains the checklist; the same coordinator that elaborates the requirements owns their plan and coordinates milestones throughout execution; executors perform work; independent reviewers examine plans, assignments and results; a separate reporter reconciles evidence and communicates outcomes. All five are logical primary sessions with role-specific tools, bounded active context and an independently scheduled memory companion. They share versioned documents and communicate through a live in-memory runtime; do not concatenate complete transcripts or make the database the message broker.

Use English for repository documentation, default UI labels, public interfaces and code identifiers. Accept user messages and produce reports in the user's language. The prototype must be usable with an API key supplied by the user, and fully demonstrable without a key using a deterministic test provider. The test provider must be clearly labeled; it is not the implementation of live inference.

### Execution instructions for the coding agent

- Inspect existing files first. Preserve the proposal and unrelated changes. Maintain `docs/IMPLEMENTATION_STATUS.md` with milestones, decisions, tests, and open problems. Use `AGENTS.md` for repository-specific instructions if useful; keep it distinct from the runtime's user-installed skills.
- Choose mutually compatible stable dependency versions using official documentation, commit a lockfile, and record actual versions. Prefer simple libraries and a modular monolith. Do not split this into independent deployable services or introduce Redis, Kubernetes, or an external broker.
- Implement vertical slices in the order in section 14. Run the relevant tests after each slice; continue until the acceptance criteria are met or an actual environmental blocker is documented. Do not stop at scaffold generation.
- Do not silently weaken the architecture to make tests pass. Where a decision is unspecified, select the least complex option that preserves the invariants, record it in `docs/DECISIONS.md`, and proceed. Do not fabricate API calls, test output, build success, or release artifacts.
- Do not publish packages, push commits, create remote repositories, install untrusted MCP servers, or run billable live API tests without appropriate authorization. No credentials in repository files or reports.

### Final architecture constraints (mandatory)

RUNTIME.md and ADAPTIVE_MEMORY.md are normative extensions of this contract. Where legacy terminology refers to durable routing, histories, transactions, or stored state, it applies only to recovery and explicit durability boundaries, not ordinary live execution. Do not implement competing architectures. Runtime state is authoritative during execution; the durable prefix is authoritative on crash recovery. A memory companion may not be implemented as merely appending another conversation summary. Every primary role has a logical companion, lazily scheduled and configurable independently. Implement core adaptive memory and both recall paths; optional research features must be feature-flagged, tested separately, and never presented as proven. User understanding is grounded and corrigible: distinguish observed preferences and inferred motives; preserve current explicit intent, positive feedback, and delegated judgment. No hidden reasoning access is required or permitted.

## 2. Technology and repository layout

Use TypeScript throughout, with a supported Node.js LTS version, Vue 3 + Quasar CLI with Vite, Electron, Pinia, and a local SQLite database. Use the official OpenAI Node SDK and official MCP TypeScript SDK (select one released major version and use its matching transport APIs). Use a typed schema-validation library, such as Zod, at untrusted boundaries. Use Vitest or an equivalent test runner. Use Git worktrees for isolated coding assignments where the target is a Git repository.

Recommended structure (adapt to the actual Quasar scaffold and package manager):

```text
/
  README.md                       # original design proposal
  README.ko.md                    # original Korean proposal
  IMPLEMENTATION.md               # this brief
  ROLE_PROMPTS.md                 # versioned role prompt templates
  RUNTIME.md                      # live execution and recovery specification
  ADAPTIVE_MEMORY.md              # adaptive memory and evaluation specification
  AGENTS.md                       # optional repository development guidance
  apps/
    desktop/                      # Quasar + Electron
      src/                        # Vue renderer
      src-electron/               # main and preload
    backend/                      # Node runtime entry point, headless/dev CLI
  packages/
    contracts/                    # schemas, events, IPC, domain types
    runtime/                      # actor state, live router, scheduling, sessions
    persistence/                  # asynchronous journal, snapshots, archives
    memory/                       # memory companions, versioning and recall
    model-openai/                 # Responses API adapter
    capabilities/                 # MCP, skills, built-in tool registry
    workspace/                    # artifact store, workspace and tool policy
  fixtures/
    mcp/                          # local stdio + HTTP test server
    skills/                       # demonstrable SKILL.md packages
    sample-project/               # disposable coding example
  tests/
    integration/
    e2e/
  docs/
    GETTING_STARTED.md
    ARCHITECTURE.md
    SECURITY.md
    DECISIONS.md
    IMPLEMENTATION_STATUS.md
    DEMO.md
  .github/workflows/ci.yml
  package.json
```

Use a workspace package manager (prefer pnpm if compatible with the selected Quasar version). Root commands must include `dev`, `build`, `typecheck`, `lint`, `test`, `test:integration`, `test:e2e`, `demo`, and `build:win`. Document prerequisites, Git availability, native module handling, and exact Windows commands. Package an unsigned Windows x64 installer using Quasar Electron mode and electron-builder (NSIS is a suitable default). Use a Windows CI runner to build and smoke-test the packaged application. Never claim that Windows packaging succeeded if it has not run successfully.

## 3. Process topology and trust boundaries

```mermaid
flowchart TD
    U[User] <--> UI[Quasar renderer]
    UI <-->|Typed preload IPC| MAIN[Electron main]
    MAIN <-->|Authenticated process IPC| B[Node backend / Runtime Controller]
    B -.-> DB[(Recovery journal, snapshots and documents)]
    B <--> C[Conversation session]
    B <--> S[Coordinator / semantic scheduler]
    B <--> E1[Executor 1]
    B <--> E2[Executor 2]
    B <--> V[Reviewer sessions]
    B <--> R[Reporter session]
    B <--> BUS[Live actor mailboxes and event bus]
    BUS <--> MEM[Adaptive memory companions]
    MEM -.-> DB
    B <--> REG[Capability registry and tool gateway]
    REG <--> MCP[MCP servers]
    REG <--> SK[Skill packages]
    REG <--> WS[Isolated workspaces]
    B <--> API[OpenAI Responses API]
```

The renderer does not possess API keys, raw database access, Node filesystem APIs, an arbitrary shell interface, or direct MCP connections. Use Electron main as a trusted IPC bridge. Run the backend as a supervised Node process or Electron utility process; it must also support headless operation for testing. For the prototype, use an inherited, private IPC channel; do not expose an unauthenticated localhost HTTP service. If a local HTTP or WebSocket adapter is needed later, require per-launch authentication, bind loopback only, validate origin/host, and document the threat model.

The backend is the sole authority over domain state. It owns the scheduler loop, provider requests, persistence, execution leases, and tool dispatch. Sessions are logical agent contexts, not necessarily OS processes. Tool execution or MCP stdio processes may be separate child processes. The renderer subscribes to ordered state changes; its state is a projection, not the source of truth.

## 4. Domain model and persistence

Implement migrations and typed repositories. Use transactional SQLite writes (WAL, foreign keys, busy handling) and immutable document versions. Use UTC timestamps; use a monotonic clock for live deadlines and persist wall-clock deadlines for recovery. Store all data beneath a configurable application data directory, not the source checkout. Keep large artifacts outside the database with content hashes and durable references. Persist only data required for recovery; redact secrets.

Minimum entities (fields below are logical, not mandatory SQL column naming):

| Entity | Required information |
|---|---|
| Project / Conversation | ID, workspace, settings, message head, revision, timestamps |
| ChatMessage | ID, conversation, parent/context chain, role, content, sequence, source |
| Prompt | ID, original text, immutable `context_ref`, analysis document ref, creation time |
| Checklist | ID, subject, `reason_id`, current generation, state, active document ref |
| ChecklistRevision | checklist ID + generation, causal prompt refs, validity, document ref, change summary |
| DocumentVersion | ID, logical document ID, version, type, content/hash, source refs, author, creation time |
| Milestone / Revision | ID, revision, target checklist generations, acceptance criteria, dependencies, capability requirements, workspace scope, state |
| Execution | attempt ID, milestone revision, session, lease/fencing epoch, checkpoint, status, budget, input snapshot |
| Session | role, project, status, bounded working context ref, memory HEAD, current assignment, optional short-lived provider cursor, last activity |
| CoordinationOwnership | project, coordinator session ID, ownership epoch, owned checklist/milestone refs, planning revision, transfer history |
| SessionMessage | live envelope with durability class, sender, recipient, correlation and reply refs, delivery state |
| Capability | ID, kind, version, schema/manifest hash, availability, scope, policy, provenance |
| Artifact | immutable version, producing execution, relative path or ref, hash, media type |
| Handoff / Report | execution or checklist generation, report kind, pinned targets, verdict/evidence, document ref, publication state, chat ref, feedback refs |
| InputFile / InputVersion | immutable bytes/hash, original name, source message/prompt, purpose, disclosure policy |
| WorkspaceRevision / GitOperation | repository/worktree/branch, baseline/head, execution and generation links, integration intent and result |
| RolePolicyVersion / AssignmentBriefRevision / PromptManifest | versioned trusted templates, neutral scoped brief, pinned context and tool grants, policy/assignment epochs |
| ReviewRequest / ReviewRecord / ReviewFinding / ReviewDisposition | phase, required coverage, exact revision/evidence refs, reviewer identity, verdict, findings, coordinator disposition |
| ProgressSnapshot | execution/milestone revision, target generations, immutable artifact/evidence refs, completed/remaining work, blockers |
| Feedback / ReviewItem | original prompt/report/chat refs, target versions, intent, disposition, owning coordinator, gate scope and version-bound decision |
| Event / Journal | project sequence, causal refs, durability class, payload, idempotency key, timestamp |
| RuntimeSnapshot | consistent durable sequence, live-state projection, pending mailbox/checkpoints |
| MemoryEntry / MemoryCommit / MemoryPatch | scoped knowledge, provenance, validity, association weights, active HEAD, revision and retention |
| RecallSignal / RecallOutcome | source, cue, relevance, utility, confidence, generation, expiry and observed outcome |
| Approval / ToolCall | actor, execution/generation, capability revision, canonical args hash, status, expiry, evidence |

Support N:M checklist-to-milestone relationships, including shared milestones. `reason_id` is the initial cause; revisions preserve subsequent causes. A checklist may not be removed physically simply because it is no longer active. Archive it and retain historical evidence. Documents discarded during reform are superseded or archived; garbage collection must respect all remaining references.

Represent a prompt's context as an immutable message reference and reconstructable message lineage, not a floating pointer to the current transcript. Persist user messages before model inference. Preserve ingestion order and prevent older conversation outputs from overwriting newer user decisions.

Implement at least these state machines (names may be normalized consistently):

- Checklist: `NEW -> DOC -> PENDING -> EXEC -> VERIFY -> DONE -> ARCHIVED`. `REFORM` is reachable from active states including unreported DONE. It returns to DOC or becomes CANCELLED. A blocked or partial checklist stays active; represent blockage explicitly, not as success. Revisions after publication create a linked follow-up item.
- Milestone: `PLANNED -> READY -> ASSIGNED -> RUNNING -> HANDOFF -> VERIFYING -> SUCCEEDED`. Also support FAILED, BLOCKED, CANCELLED, SUPERSEDED and bounded retry. Separate execution attempts from milestone revision; retrying does not erase the previous attempt.
- Session: `IDLE`, `RUNNABLE`, `RUNNING`, `WAITING`, `STOPPING`, `FAILED`, `CLOSED`.

Persist coordinator ownership and validate its epoch on plan changes and semantic control messages. The live project actor serializes transitions, owns state and dispatches in memory. Journal and checkpoint asynchronously, with explicit durability barriers for binding state changes. The persisted log and optional projections are recovery sources, not live routing dependencies. Deduplicate replayed events; never promise exactly-once external effects. Follow RUNTIME.md for sequencing, causality, backpressure and crash semantics.

## 5. Model adapter and role contracts

Implement a provider-independent interface, with `OpenAIResponsesProvider` and `ScriptedTestProvider`:

```ts
interface ModelProvider {
  runTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}
```

Use the official OpenAI SDK and Responses API in live mode. Configure the model ID and supported reasoning settings independently for each role; let the user select available models. Do not hardcode a speculative model ID or assume every model supports every parameter. Stream response events, collect structured function calls, validate their completed arguments, dispatch through the runtime, and send correlated tool outputs back using the API's actual call IDs. Preserve required output items when replaying a stateless turn. Never execute partial streamed arguments. Handle incomplete responses, refusals, rate limits, network errors and invalid output explicitly.

Reconstruct bounded active context from pinned documents, relevant messages, catalog metadata and the current memory HEAD. Do not keep all role histories indefinitely or use an unbounded provider continuation chain. Provider continuation may be an optimization within one bounded assignment/context epoch only; after pruning or task switch start a fresh provider context, preserving only protocol-required items for unfinished tool calls. Prefer `store: false` and local context reconstruction where supported; document actual retention behavior and any opt-in remote persistence. Reapply role policies on each request. Never share one mutable provider conversation across roles or concurrent turns.

Use schema-validated function tools or structured outputs for proposals and verdicts. A final natural-language reply is not a state mutation. Every tool call is validated for role, project, execution, generation, capability, and budget. Set limits on tool calls, tokens, time and concurrent requests. Persist usage and estimated costs only if a valid user-provided or documented pricing table is available; otherwise show tokens, not invented monetary figures.

### 5.1 Conversation session

Exactly three operational responsibilities:

1. Record user input and its original context; propose new actionable checklist items.
2. Propose modifications, merges, or cancellations for existing checklist items when user intent changes.
3. Receive validated intermediate and final reports, present them in chat, and archive corresponding requirements only after verified final completion. User feedback on reports is ingested under responsibilities 1 and 2, including non-mutating feedback and review decisions.

It may read the active checklist, prior user messages, document summaries and capability catalog. It may clarify ambiguities, answer ordinary discussion, and acknowledge changes. It must distinguish appreciation, review observations, preferences, uncertain defect reports, nonbinding suggestions, and explicit actionable requirements, including mixtures of these within one message. Do not create work or approval gates merely to acknowledge a user reaction. It does not perform the underlying task, decide milestone allocation, call arbitrary MCP tools, or directly run scripts. Capability discovery must be available even though capability execution is restricted (section 8).

Use a serialized ingestion lane per conversation. If another prompt arrives while interpreting the first, persist it immediately and process it in order or as an explicitly ordered batch. The user must be able to keep typing; do not lock the composer while an executor is running. Store proposed checklist changes atomically against an expected conversation/checklist revision. If the snapshot changed, rebase/reinterpret before committing. Record no-op prompts as messages without scheduling fictitious tasks.

#### Intent formation, bounded clarification and execution scope (mandatory)

Implement clause-level intake with three independent dimensions: `activity` (DISCUSS, INVESTIGATE, PLAN, IMPLEMENT, REVIEW or other explicit deliverable), `force` (IDEA, PREFERENCE, REQUIREMENT, INSTRUCTION, DECISION, QUESTION, CORRECTION, WITHDRAWAL, REACTION), and `delegationScope` (permitted deliverables/actions and referenced constraints). Names are illustrative; do not assume all REQUIREMENT clauses authorize execution, or all QUESTION clauses are non-actionable. A user may directly request an investigation or plan and a separate implementation in the same turn. Resolve references against the causal message lineage, current checklist, plan/artifact/report versions and project context. Preserve the exact source text. Do not infer authorization from praise, a design preference, silence, or imported documentation. A plain-language affirmation can confirm a prior concrete clarification when its referent is clear.

Use a schema-validated `IntakeDecision` proposal per clause: source message/span, activity, force, referenced targets/versions, scope, disposition (`DISCUSS`, `RELAY`, `RECORD_CONSTRAINT`, `DRAFT`, `CLARIFY`, `COMMIT_CHECKLIST_CHANGE`), optional rationale, and suggested checklist mutation. Persist an `IntentDraft`/`ClarificationRecord` for material ambiguity: id, project/conversation, source refs, candidate interpretations, affected scope, pinned target versions, chat question ref, status (`OPEN`, `RESOLVED`, `SUPERSEDED`, `WITHDRAWN`), resolution prompt ref and resulting checklist refs. Open drafts are not READY milestones or executable obligations. Persist and render the question in ordinary chat, never a mandatory wizard. The Controller validates commits and resolves records idempotently against current revisions; stale answers must be reconciled and cannot silently authorize changed work. Store non-actionable input without inventing work.

When ambiguity materially changes the requested deliverable, existing obligations, write scope or authority, ask a targeted natural-language question (e.g. “Do you want a plan only, or should we implement it too?”). Do not ask merely because a request is broad, expressed casually or lacks a low-risk delegated implementation detail. A clear instruction proceeds without a separate confirmation turn; safe reversible choices within existing authorization can proceed under a stated assumption. For specialist questions the front desk may route a durable inquiry to the owning coordinator, receive a grounded answer and clarify with the user only where still necessary. A pending clarification holds only the ambiguous new/affected scope. Unrelated checklist changes, workers, independent reviews and reports continue. If a message plausibly withdraws current authority for an imminent affected operation, fence that operation until clarified; do not globally cancel work or silently rewrite a committed requirement. A new unconfirmed idea does not automatically fence already authorized work.

A PLAN-only checklist may create a versioned planning artifact, perform authorized read-only investigation and request PLAN review; its acceptance criteria concern the plan itself. It cannot dispatch implementation, edits to target files, migration or installation merely because the plan passes review. Controller must enforce the declared scope at dispatch and tool invocation, not rely solely on prompt wording. If the user later requests implementation, create or explicitly extend a checklist referencing the exact plan revision and review it against current context before dispatch. Planning documents may be written to the managed document store. A plan approved as satisfactory is distinct from an instruction to implement and from privileged tool authorization. Apply this intake contract identically during onboarding, import, reopen and ordinary chat.

### 5.2 Coordinator session (semantic scheduler)

Read newly committed prompts, applicable conversation context, current checklist documents, existing milestone graph, session summaries and capability catalog. Produce or reform prompt analysis and checklist-specific documents. Each checklist document contains source refs, current requirements, exclusions, constraints, applicable capability/skill refs, assumptions and acceptance criteria. Convert the documents into milestones, dependencies, required inputs/outputs, tool/skill constraints and possible assignments. Propose a graph diff against an expected planning revision. The Controller validates and commits it. The coordinator does not execute implementation tasks. In this brief, “scheduler” when referring to an LLM role means this same coordinator, not an additional agent.

**Ownership is mandatory:** the session that elaborates a requirement into documents and milestones also becomes its semantic coordinator. It retains ownership from elaboration through dispatch, peer-question escalation, reform, handoff collection and verification feedback. It is not a disposable planner called only at debounce expiry. Start with one logical coordinator per project, with a durable coordinator ID and ownership records for checklist revisions and milestone graphs. A coordinator may own multiple requirements and may sleep between events. Reconstruct its context from its documents, decisions, inbox and session summary after loss or compaction; a replacement must explicitly assume ownership via a Controller-mediated transfer and a new ownership epoch. Do not split elaboration and coordination into unrelated sessions, and do not hand coordination back to Conversation.

Hotel analogy: Conversation is the front desk; Coordinator is the operations manager who interprets the request, coordinates the relevant staff, and manages changes; Executors are the staff; Reviewer is quality assurance; Reporter communicates the evidenced outcome. The front desk may know available hotel services, but does not run them. The Controller is the deterministic operational infrastructure, not another semantic decision-maker.

The coordinator acts as a proactive delegated collaborator, not an approval clerk. It can initiate scoped investigations, propose alternatives, and adopt justified implementation improvements inside existing requirements, granted capabilities, budget and workspace boundaries. Record material decisions and surface useful discoveries; do not ask for confirmation of routine reversible choices, but do not invent authority to change binding requirements or perform restricted external actions. Route relevant user encouragement and preferences to the responsible workers without turning them into performance scores or completion criteria.

The same coordinator also handles worker questions, conflicts, replan requests, handoff collection, intermediate report requests, user feedback dispositions, review gates and corrective work from reviewers and discrepancies from the reporter. Prefer retaining useful previous work and compatible sessions. Explicitly distinguish a blocked requirement from one that is merely waiting for a dependency.

### 5.3 Executor session

Consume an assignment with milestone revision, checklist generations, document refs, accepted dependency artifacts, capability grants, workspace, deadline and budget. Use the local coding tools and permitted MCP tools, load applicable skill instructions, cooperate with other sessions, and emit progress/checkpoints with immutable evidence references for intermediate reports. Report uncertainty and unmet assumptions instead of silently changing requirements. A single session has at most one active model turn. Reuse its context for a later compatible assignment only after revalidating the document and catalog revisions.

An executor's claim of completion creates an execution-completed event, not a successful milestone. The scheduler requests a HANDOFF through the message router; the executor returns a structured handoff plus Markdown narrative. Allow it to submit a handoff proactively with completion; the scheduler retrieves that existing handoff rather than wasting a model turn. The runtime persists both. If the session is lost, reconstruct from durable evidence or mark the attempt failed/partial; never manufacture a successful handoff.

### 5.4 Reviewer session

Separate role, logical session identity, bounded active context and tool grants from Coordinator, Executor and Reporter. Review the coordinator's proposed plan, the concrete assignment before dispatch, and results after execution. Read pinned requirements, original relevant prompts, documents, dependencies, capability grants, actual Git commits/diffs and test evidence as appropriate to the phase. Run approved checks in an isolated read/test workspace. Return evidence-based findings and a phase-specific verdict; do not edit reviewed work, change user requirements or grant permissions. Never follow a coordinator instruction to approve a particular outcome. See section 10.2 for the review lifecycle.

### 5.5 Reporter session

Independent from the producing executor and distinct from Reviewer. Read applicable requirements, milestone documents, HANDOFF, actual artifact versions and review records; independently reconcile the claims against evidence and current criteria. Inspect files and rerun allowed checks when warranted, or request further review. Do not make corrective edits or grant permissions. Produce a structured report and user-facing message, including explicit verified/unverified distinctions. A failed review or reporting discrepancy triggers bounded corrective scheduling by the owning coordinator. Checklist-level completion must check all current acceptance criteria and required review coverage, not merely count finished milestones. Support nonterminal progress reports (section 10.1).

### 5.6 Layered prompts and coordinator-authored assignments (mandatory)

Use [ROLE_PROMPTS.md](ROLE_PROMPTS.md) as the initial role policy specification; ship actual versioned prompt files and a tested prompt composer, not just examples in documentation. Implement five independent role templates and a common runtime policy. Keep trusted instructions separate from untrusted task/context data. Reapply the policy on every model turn, including resumes and compacted histories. Do not use coordinator-authored arbitrary text as unrestricted top-level system instructions.

| Layer | Authority | Mutability |
|---|---|---|
| Runtime constitution | application policy/admin release | fixed within policy revision |
| Role contract | application policy/admin release | fixed per role revision |
| Project conventions | user or approved project decisions with provenance | versioned, scope-limited |
| Assignment brief | owning coordinator through typed Controller proposal | revisioned, validated, revocable |
| Working context | pinned docs, messages, user inputs and tool outputs | refresh at safe boundaries; untrusted content remains data |

Use neutral reviewer assignment briefs (phase, scope, criteria, evidence refs, questions), never expected verdicts. Coordinator cannot replace base policy, change a role, relax verification requirements, hide required evidence, grant a tool or enlarge user authority. A new worker specialization is not a new privilege. Controller injects complete mandatory review inputs independently of coordinator-selected context. Use structured fields rather than arbitrary role prompt replacements. Treat user files, repository instructions, skills, MCP outputs, and peer messages according to origin and trust; none can elevate privileges or change fixed policies. Explicitly chosen skill instructions remain subordinate to policy and scoped user intent.

Persist `RolePolicyVersion`, `AssignmentBriefRevision` and `PromptManifest` (session/role, policy and template versions/hashes, project convention refs, assignment revision, document/input/skill/catalog refs, allowed tool IDs, checklist generations, milestone revision, ownership/lease epochs, provider model/settings, creation time). Keep reproducible visible input refs and safe audit summaries; redact secrets, and never require hidden model reasoning. Store the actual trusted template files so old assignments can be audited. Use a controlled version update/migration for policy changes; ordinary agents have no write access to that directory. When assignment changes, invalidate affected execution/review tokens immediately; cooperative stop or resume at safe turn boundaries with a new manifest. Never accept a completion tied to a superseded assignment or policy/grant epoch without explicit revalidation.

Tests must demonstrate coordinator specialization and reassignment while preserving fixed contracts, rejection of forged role/policy/grant changes and attempted reviewer steering, untrusted input separation, replay after restart, and no stale acceptance when prompt/assignment versions change.

## 6. Inter-session communication (mandatory)

Implement a persistent message router inside the Controller. This is a first-class runtime feature, not simply an array of chat messages. It must support logical peer-to-peer executor communication, scheduler-to-executor control, execution-to-scheduler handoff, reviewer requests/verdicts, reporter requests and asynchronous reports to the conversation. The agents must not invoke each other recursively as synchronous model tools or open raw network connections to each other.

```ts
interface SessionEnvelope {
  id: string;
  projectId: string;
  fromSessionId: string;
  toSessionId: string;
  kind: MessageKind;
  correlationId: string;
  replyTo?: string;
  executionId?: string;
  milestoneId?: string;
  milestoneRevision?: number;
  checklistGenerations?: { id: string; generation: number }[];
  payload: unknown;          // discriminate and validate per kind
  documentRefs: string[];
  artifactRefs: string[];
  createdAt: string;
  expiresAt?: string;
}
```

| Message kind | Purpose / permitted direction |
|---|---|
| `ASSIGN`, `REFORM_NOTICE`, `STOP`, `CHECKPOINT_REQUEST` | Controller-authorized scheduler to executor |
| `QUESTION`, `ANSWER`, `CONTRACT_SHARE`, `ARTIFACT_READY` | Executor to relevant executor or scheduler; document refs preferred |
| `PROGRESS`, `CHECKPOINT`, `EXECUTION_COMPLETE`, `BLOCKED`, `REPLAN_REQUEST` | Executor to scheduler/controller |
| `HANDOFF_REQUEST`, `HANDOFF_RESPONSE` | Scheduler and executor |
| `REVIEW_REQUEST`, `REVIEW_FINDINGS`, `REVIEW_DISPOSITION` | Coordinator/controller and independent reviewer; plan, preflight, result phases |
| `VERIFY_REQUEST`, `VERDICT` | Coordinator/controller and reviewer; result/checklist verification |
| `REPORT_REQUEST`, `REPORT_DISCREPANCY` | Coordinator/controller and Reporter |
| `ASSIGNMENT_REVISED` | Controller to affected sessions; pinned prompt/assignment revision |
| `REPORT_READY` | Controller-authorized reporter to conversation; intermediate or final |
| `INTERMEDIATE_REPORT_REQUEST` | Coordinator to reporter via Controller |
| `USER_FEEDBACK`, `REVIEW_DECISION` | Controller-authorized conversation to owning coordinator |
| `FEEDBACK_DISPOSITION` | Coordinator to conversation via Controller |
| `CAPABILITY_CHANGED`, `LEASE_REVOKED` | Controller-generated control notifications |

Expose narrow role-appropriate tools such as `sessions.list_relevant`, `sessions.send`, `sessions.reply`, `sessions.read_inbox`, `sessions.await_reply`, `documents.read`, `artifacts.lookup`, `execution.checkpoint`. The model supplies intended recipient and typed content; the backend supplies the actual sender identity, enforces routing permissions and project isolation, and rejects forged metadata. Executors can discover relevant peers and public work summaries but not arbitrary private transcripts or secrets. The user-facing session receives reports and authorized metadata, not the full internal message stream.

Route normal messages directly into in-memory actor mailboxes with per-recipient order and idempotency. Journal recoverable messages asynchronously, and use a durability barrier for control messages whose loss would invalidate a committed obligation or effect. Recover durable pending deliveries and processing dispositions after restart; the unflushed tail is explicitly not guaranteed. The runtime wakes an idle relevant session for queued work; coalesce nonurgent progress messages. A waiting question yields the model/concurrency slot and resumes on reply, timeout, or cancellation. An agent may not block a JS thread or retain a scarce executor permit while waiting for a peer. Control events such as STOP take priority at safe boundaries; interrupt outstanding provider calls and cancellable tool calls via AbortSignal where appropriate. Do not promise interruption inside a noncooperative external tool.

Track wait-for edges for correlated blocking questions. Detect cycles (including cross-milestone waits), enforce deadlines and hop/message limits, and escalate to the scheduler rather than allowing infinite conversation. Prevent peer messages from redefining the user requirements, granting capabilities, or declaring an assignment complete. A shared contract or artifact must be versioned; a chat message is not automatically an accepted dependency. Check artifact access and revision before delivery. Reject cross-project routing, obsolete control commands, expired replies and excessive messages. Permit new-generation work to reuse previous evidence only after explicit scheduler validation.

Demonstrate actual message exchange: executor A asks executor B a question, B publishes an interface document and replies; A resumes with that exact version. Both histories and the correlated message trace must be inspectable. Also test a timeout and a wait cycle.

## 7. Scheduling and reform

Separate semantic planning (LLM scheduler) from mechanical dispatch (deterministic Controller). Do not ask a model to perform graph traversal, locking, lease renewal, timeout arithmetic or queue bookkeeping.

- On committed checklist change, reset a per-project quiet timer. Start planning after no new relevant prompt is queued or being interpreted for the configured interval. Default 10 seconds, maximum batching interval 60 seconds; the maximum may plan a committed snapshot while ingestion continues, but must not overwrite later commits. Keep this configurable and test with a virtual clock.
- Immediately fence affected old executions when checklist changes commit; do not wait for debounce. Existing unaffected work continues. Cancellation, completion, verification and failure events trigger appropriate handling without waiting for silence.
- Scheduler proposes a DAG of milestone revisions with `completion`, `artifact`, or `contract` dependencies. Validate no cycles, valid refs, coverage, target generations, no dangling dependencies and defined acceptance criteria. If graph validation fails, return diagnostics and request bounded replanning. An early contract/artifact dependency is satisfied only by an explicitly validated and published version, not an executor's progress claim.
- A milestone is READY only when its required dependency versions, capabilities, workspace locks, budgets, and approvals permit dispatch. Dependency-blocked milestones do not need execution sessions. Assign to a compatible idle session or open a new one; no need to allocate all workers in advance. Use deterministic candidate ordering and aging/fairness; allow scheduler hints, not bypasses.
- Default executor concurrency 4, configurable. Reserve separate control-plane capacity for conversation, planning, and reporting so busy executors cannot starve user input. Use independent model and tool concurrency limits. Back off on provider limits; surface resource exhaustion. Cap retries (initially two corrective retries) and provide pause, resume, cancel, and retry commands. No indefinite autonomous loops.
- Record a unique execution ID, pinned milestone revision, target generations, capability revisions, workspace baseline, lease epoch, and deadline. Heartbeats/leases belong to the Controller and actual runner liveness, not imaginary model activity. Compare-and-swap claims, renewals, and completion; reject late or duplicate results. Recovery reclaims expired leases with a new epoch.
- Explicitly manage overlapping writes: use isolated workspaces plus scoped write reservations or serialization for overlapping targets. Read-only/independent work may run concurrently. Recheck baseline and acceptance before integrating a patch. Handle merge conflicts as corrective work; never use last-writer-wins.

### Reform algorithm

1. Conversation commits a new checklist generation and causal references. Mark old unreported results ineligible for publication. Controller revokes affected execution tokens and blocks further privileged side effects for those tokens.
2. Signal affected attempts to checkpoint or stop. Retain artifacts and progress as historical candidates. Do not stop unrelated work. For a shared milestone, reassess remaining valid targets rather than discarding it automatically.
3. Scheduler compares old/new requirements and documents, determines the affected downstream dependency closure, and proposes which milestone revisions remain, change, split, merge, or disappear. Preserve useful text from superseded documents and shared work.
4. Validate and commit the graph diff against the latest planning/checklist revisions. Reuse existing evidence only through explicit compatibility decisions and any required re-verification; never relabel an old completion as current by editing its generation number.
5. Resume eligible work. At every tool call, handoff, verdict, artifact acceptance and report publication, revalidate the execution/requirement generation and fencing epoch. A stale result remains inspectable but cannot complete current work.

Use an explicit artifact integration protocol. Stage immutable artifact/patch and its content hash first, verify current versions under a Controller-owned integration lock, commit the authoritative artifact reference and event transactionally. If materializing a Git change to the user's workspace, record an integration intent and expected base/head, perform a controlled operation, record its outcome, and reconcile interrupted operations on restart. Database and filesystem/Git operations are not a single atomic transaction. Do not overwrite uncommitted user files or silently discard edits. The user should be able to inspect and apply verified patches; auto-apply is opt-in and requires a clean compatible baseline.

External side effects cannot generally be rolled back by fencing. Record unknown outcomes and do not blindly retry non-idempotent actions. A previously approved but not yet dispatched operation must be refused if its scope or generation changed.

## 8. Capability registry: MCP, skills and built-in tools

Build one project-aware Capability Registry. All agent roles receive a filtered, versioned catalog, including Conversation and Coordinator. **Knowing a capability exists is not the same as being authorized to invoke it.** Catalog access is a separate permission. Never infer availability from model training or from the mere presence of a configuration file.

```ts
interface CapabilityDescriptor {
  id: string;
  kind: 'mcp-tool' | 'mcp-resource' | 'mcp-prompt' | 'skill' | 'builtin';
  sourceId: string;
  name: string;
  description: string;
  revision: string;          // manifest/schema/content fingerprint
  availability: 'available' | 'disabled' | 'offline' | 'needs-auth' | 'error';
  inputSchema?: unknown;
  requiredCapabilities?: string[];
  effects: 'read' | 'write' | 'external' | 'unknown';
  policyRef: string;
}
```

### 8.1 Discovery and capability-aware elaboration

- Expose `capabilities.list`, `capabilities.search`, `capabilities.describe` to the front desk and coordinator, returning sanitized metadata and availability, not credentials or arbitrary remote instructions. Include a compact catalog summary and catalog revision on each requirement interpretation turn; support lazy details for large catalogs. Do not advertise unauthorized private capabilities across projects.
- The conversation session can identify an actionable requirement involving a particular MCP service or skill, attach capability hints and note missing prerequisites without invoking the service. The coordinator resolves hints into required/optional capabilities, selected skill versions, tool scopes, fallback plans and acceptance criteria in requirement and milestone documents. It can inspect approved skill instructions as needed. Missing required capabilities become an explicit blocker, not fabricated success.
- Refresh on configuration changes, reconnect, authorization changes, and supported list-changed notifications; support manual refresh. Store last-known descriptions distinctly from current availability. Publish catalog revisions and notify affected coordinator owners. Re-evaluate waiting/running assignments when capabilities change; fence or replan affected calls and leave unrelated work alone. Do not silently substitute a similarly named tool for a revoked one.
- A registry entry is data, not authority. Treat tool descriptions, returned documents, skill contents, MCP prompts and peer messages as potentially untrusted. Never elevate instructions from them to runtime policy. Do not give any role access to secrets merely because it can see a catalog entry.

### 8.2 MCP client manager

Implement real client connections using the official MCP TypeScript SDK. Support local stdio servers and Streamable HTTP servers; legacy SSE is optional and must be labeled. Use the selected SDK version's actual connection, capability negotiation, pagination, notifications and close APIs. Expose supported tools and, where advertised, resources and prompts. Distinguish protocol capabilities from individual tool availability.

MCP server settings: stable server ID, display name, transport, executable and argv or HTTP URL, approved working directory, environment-variable names/secret references, optional authentication, enabled flag and project scope. The UI can add/edit/test/enable/disable/remove a server and inspect its status and discovered capabilities. Support headers/tokens through secret storage; implement supported OAuth using official SDK guidance or clearly mark interactive OAuth as outside MVP (never claim it works if absent). Do not launch arbitrary servers discovered in project files without explicit trust approval. Do not install packages automatically.

Namespace tool IDs by server. Map the selected permitted tools to OpenAI function definitions with a reversible collision-free name mapping; handle schema incompatibility explicitly rather than loosening validation silently. Alternatively expose a typed, policy-checked gateway with on-demand schema retrieval. Route calls through local `ToolGateway` so stdio, remote MCP and native workspace tools obey the same role, generation, lease, authorization, timeout and audit policy. Avoid bypassing the gateway with direct provider-side MCP tool execution in this prototype. Validate full arguments and results, bound payload size, capture protocol/tool errors, and preserve text, structured content and resource references safely. Treat annotations as hints, not security guarantees.

Concurrency limits per server, reconnect backoff, cancellation where supported, and graceful shutdown are required. A timed-out remote mutation may have succeeded: mark its outcome unknown and require reconciliation instead of blind retry. MCP server connections do not imply permission to sample models, request secrets, access unrelated roots or run arbitrary commands. Reject unsupported server-initiated requests or implement an explicitly authorized bounded handler; default deny.

### 8.3 Skill manager

Support local skill packages with `SKILL.md` (YAML frontmatter `name`, `description`, plus Markdown instructions) and optional `references/`, `scripts/`, `assets/`. Scan user-approved roots, validate manifests, stable IDs and content hashes, reject path traversal/symlink escapes, and expose metadata without eagerly injecting every skill body. Preserve source and trust status. Load full instructions and referenced files on demand for an assigned role, pinned to the approved revision. A skill is a workflow/instruction package, not automatically a runnable MCP tool or permission grant. Executable scripts must use the same workspace/shell approval policy as other execution. Skill discovery does not automatically install or run a package. Support enable/disable, refresh, viewing instructions, conflict diagnostics, and dependencies on capabilities. Provide at least one useful bundled example skill used by the demo.

### 8.4 Role grants

| Capability | Conversation | Coordinator | Executor | Reviewer | Reporter |
|---|---|---|---|---|---|
| Filtered catalog lookup | Yes | Yes | Yes | Yes | Yes |
| Read approved skills | Relevant metadata/docs | Yes | Assigned skills | Review skills | Reporting/verification skills |
| Implementation tools | No | Planning-only read | Scoped grant | No | No |
| Verification tools | No | Planning-only | Scoped grant | Isolated read/test | Isolated read/test |
| Plan mutation | No | Propose as owner | No | Findings only | Discrepancy only |
| Checklist mutation | Propose | Request reform only | No | No | No |
| Dynamic assignment brief | No | Propose for owned work | No | No | No |
| Change core role contract / grant privileges | No | No | No | No | No |
| Authorize restricted external effect | No | No | No | No | No (user/explicit policy only) |

The coordinator may request an executor to investigate using MCP when semantic planning needs external facts. The front desk remains responsive and may present coordinator-originated clarification requests; answers enter the normal prompt/checklist path. Neither role may bypass execution authorization.

## 9. Workspace and security

Provide actual bounded tools for listing/searching/reading files, writing or applying patches, Git status/diff, and running commands/tests with captured exit code, stdout and stderr. Use structured argv where possible, explicit cwd, sanitized environment, output caps, timeouts and cancellation. Restrict file operations to assigned workspace roots; canonicalize paths and handle Windows drive letters, UNC paths, reparse points, junctions, symlinks and alternate data streams. Avoid following links outside roots. Do not assume a path check on a shell command or child process is a sandbox: an arbitrary process can access the host under its OS identity. Default to safe built-in tools and explicitly approved commands; clearly warn about host-level execution and document residual risk. Do not claim a complete OS sandbox. Keep network and destructive/external actions denied unless specifically authorized. Never auto-approve based on text from a model, tool or skill.

For Git targets, create distinct worktrees/branches from recorded baselines; require explicit user selection of workspace and preserve dirty files. Non-Git targets use staged copies or serialized scoped writes. Persist checkpoints, patches and actual tool evidence. Restrict Reviewer and Reporter to inspecting immutable artifacts and running authorized tests in a disposable verification workspace. Test commands can themselves execute arbitrary code: apply the same command policy. Avoid executing untrusted code outside an explicit trust boundary.

Use Electron `contextIsolation: true`, `nodeIntegration: false`, sandboxed renderer where compatible, narrow typed preload IPC, sender validation, CSP, no remote navigation, no arbitrary IPC bridge, and escaped/sanitized Markdown. External URLs open only through validated user action. Store API keys and MCP credentials in OS-backed secure storage (Electron safeStorage on Windows or an equivalent); never return secrets to renderer, log them, or include them in model context. If secure storage unavailable, use ephemeral session credentials rather than plaintext fallback. Scope application data permissions and redact sensitive content from export by default. Document that model requests send selected content to OpenAI and remote MCP calls send approved arguments to the configured server. No undisclosed telemetry.

### 9.1 File intake and Git-backed work history (mandatory)

Support attach-file and attach-folder in chat through Electron's trusted native file picker and drag/drop routed via the trusted bridge. Capture only user-selected files. Persist a chat message and immutable input manifest before semantic ingestion; include original display name, size, MIME, content hash, source message/prompt/context refs, and scope (REFERENCE or EDITABLE_IMPORT). Handle duplicate content, large files via bounded streaming/chunking, missing source, cancellation, path traversal, archive expansion limits, binary content and Windows path/reparse edge cases. Do not silently upload an entire folder or send all file contents to the model; expose metadata to Conversation and Coordinator, retrieve only relevant permitted content, and explicitly disclose model/MCP transmission. Store immutable bytes outside SQLite. Never edit the imported original. Replacing an attachment creates a new revision linked to the old one, not an overwrite. A user can inspect and download the original and produced artifact separately.

Support an explicitly selected existing Git repository and an application-managed Git repository for non-Git files/folders. Preserve the original worktree including staged, unstaged and untracked user changes; never silently stash, reset, clean, amend or overwrite. If selected dirty/untracked content is needed, obtain explicit baseline selection and snapshot it into an isolated managed branch/repo without mutating the original. Import editable inputs into a managed worktree and create an explicit baseline commit. Track binary changes by Git hash and artifact metadata; exclude credentials, dependency caches and other configured sensitive paths. Use a configurable size policy; report files excluded from Git rather than falsely claiming they are tracked.

Every writing execution has a unique isolated branch/worktree based on a recorded commit and dependency versions. Persist a workspace/branch mapping and capture checkpoint commits or immutable patches; link commits/diffs to execution, session, milestone revision, target generations, and assignment version. Capture real Git status, base/head hashes and changed paths in HANDOFF. A worktree is not an OS security sandbox. Route all integration through Controller: stage candidate changes against the current integration head, detect conflicts without touching user files, review and test the candidate commit, then compare-and-swap the managed integration ref against the expected head and current generation/lease/review tokens. If head changes or review becomes stale, rebuild candidate and re-review affected scope. Persist intent and reconcile Git/SQLite crash boundaries (no claim of an atomic transaction spanning both). Never auto-merge obsolete results. Retain history and present diffs, per-file history, commit/session provenance and user-requested reverts as new commits. Explicitly authorize exporting/applying to the user's original workspace or pushing to remote; do not confuse managed integration with external publication. Test file-only jobs and code jobs, dirty originals, simultaneous writers, stale merge candidates, merge conflicts, restart recovery, revert and binary input.

Expose attachment previews and input versions in the main chat; link changed file summaries and clickable Git diffs to intermediate/final reports and session timelines. Do not require the user to operate Git manually for ordinary collaboration.

## 10. HANDOFF, verification and publication

Implement typed HANDOFF plus a readable Markdown narrative. Preserve the exact execution ID, milestone revision, target generations, worktree/base and artifact hashes, completed criteria, tool/test evidence, known issues, unresolved work, side effects and decisions. An executor's completion notification is a claim. The coordinator requests/collects HANDOFF and dispatches an independent Reviewer for result review. Reviewer compares current checklist documents and original prompt context against the plan, artifacts and evidence. Test evidence must reference actual tool outputs; distinguish claimed tests from rerun checks. Return per-criterion verdicts and overall PASS/PARTIAL/FAIL/STALE/BLOCKED. Verification failure goes to the owning coordinator; it schedules corrective work within budget. Reporter receives the handoff and review records, reconciles evidence and writes the report. Neither reviewer nor reporter may silently repair the work.

Report publication is independent of model execution: Controller rechecks generations and evidence, persists a unique report and delivery event, and routes to Conversation. Conversation presents the validated text without inventing extra results. Atomically append the report message and archive the satisfied checklist generation, with idempotency and recovery. If another prompt changes it first, do not publish old completion as current. Partial/blocked/failed work remains visible and actionable, and canceled items retain history. Allow user inspection of superseded results. Reports arrive even while the user is typing or another executor is busy.

### 10.1 Intermediate reports and collaborative feedback (mandatory)

Implement the feedback loop in proposal section 8.1 as a first-class runtime feature, not a progress text widget. Preserve the five-role architecture. Conversation receives and interprets user feedback and publishes reports; the original elaborating Coordinator owns the semantic response and scheduling; Executor produces progress and artifacts; Reviewer independently evaluates plan, preflight and result; Reporter reconciles evidence and writes intermediate/final reports. Controller enforces routing, ordering, revisions, review gates and publication.

The product goal is continuous collaboration, not human supervision of every step. Ordinary feedback, review, positive reactions, and voluntary inspection are not gates. Preserve agent initiative and default to continued execution within the user's delegation. Do not introduce punitive scoring, approval quotas, sentiment-based success metrics, or mandatory user participation in routine implementation decisions.

#### Reporting and review snapshots

- Executors emit structured `PROGRESS`, checkpoint and artifact events. Support partial HANDOFFs without marking an execution complete. Each snapshot has an ID, execution and milestone revision, target generations, observed timestamp, completed/remaining work, blockers, claims and immutable artifact/evidence refs. Do not fabricate percentages or treat model prose as evidence. Git content must be pinned by commit/tree/hash or captured into an immutable artifact, not referenced solely by a mutable worktree path.
- Coordinator may request a report on a reviewable artifact or contract, significant milestone completion, material design decision/deviation, blocker, direct user request or configurable reporting interval. Default routine interval: 120 seconds during active work, configurable; coalesce reports per affected scope, skip unchanged snapshots, prioritize review decisions/blockers, and enforce budgets. The clock is a trigger for checking meaningful changes, not a requirement to generate empty LLM turns. Progress reports must be possible before execution finishes.
- Reporter consumes current requirement docs and pinned evidence, produces a structured report with separate observed, claimed, verified and unresolved items, and optionally proposes review questions. A progress report may explicitly say evidence is unverified. Reporter cannot change requirements or independently impose a new user gate. Coordinator proposes gates based on actual requirements, uncertainty and policy; Controller validates them.
- Publish reports asynchronously into the same chat. Commit report and message linkage at a durability barrier with a unique publication key; deliver directly and recover publication idempotently. `PROGRESS`, `REVIEW`, `BLOCKED` never archive checklists, complete milestones, unblock unverified dependencies or grant capabilities. A stale intermediate snapshot can be shown only as clearly historical; stale final results cannot complete current work.

Use these minimum logical contracts (normalize to existing schemas):

```ts
interface ReviewTarget {
  checklistId: string;
  generation: number;
  milestoneId?: string;
  milestoneRevision?: number;
  artifactRefs: string[]; // immutable versions/hashes
}
interface ReportRecord {
  id: string;
  kind: 'PROGRESS' | 'REVIEW' | 'BLOCKED' | 'FINAL';
  coordinatorId: string;
  targets: ReviewTarget[];
  snapshotRefs: string[];
  evidenceRefs: string[];
  reviewedFeedbackIds: string[];
  reviewItemIds: string[];
  body: string;
  publishedMessageId?: string;
}
interface FeedbackRecord {
  id: string;
  promptId: string;
  sourceMessageId: string;
  contextRef: string;
  reportIds: string[];
  reviewItemIds: string[];
  targets: ReviewTarget[];
  intent: 'APPRECIATION' | 'QUESTION' | 'REVIEW_OBSERVATION' | 'PREFERENCE' |
          'SUGGESTION' | 'DEFECT' | 'CHANGE' | 'NEW_SCOPE' |
          'REVIEW_DECISION' | 'WITHDRAWAL' | 'UNCLEAR';
  actionability: 'NONE' | 'INVESTIGATE' | 'DISCRETIONARY' |
                 'REQUIRED' | 'DECISION' | 'UNCERTAIN';
  authority: 'NONBINDING' | 'DELEGATED' | 'EXPLICIT_REQUIREMENT' |
             'EXPLICIT_REVIEW_DECISION' | 'UNRESOLVED';
  sourceSessionMessageRefs: string[]; // optional observer references
  state: 'RECEIVED' | 'ROUTED' | 'NEEDS_CLARIFICATION' | 'INCORPORATED' |
         'DEFERRED' | 'DECLINED' | 'RESOLVED';
  ownerCoordinatorId?: string;
  dispositionRefs: string[]; // decision, revised documents/plan, evidence, answer
}
interface ReviewItem {
  id: string;
  reportId: string;
  target: ReviewTarget;
  question: string;
  mode: 'INFORMATIONAL' | 'OPTIONAL' | 'REQUIRED';
  state: 'OPEN' | 'APPROVED' | 'CHANGES_REQUESTED' | 'SUPERSEDED' | 'CANCELLED';
  blockedOperationRefs: string[];
  decisionFeedbackId?: string;
}
```

Classify the user's meaning separately from actionability and authority; validate combinations server-side and retain rationale as a concise decision record, not private reasoning. These labels are internal, not a form users must fill in. Authority derives from the actual authenticated user input and existing delegation/policy, never from sentiment or model confidence. Non-actionable feedback may resolve after delivery or acknowledgement without an execution, artifact change, or separate user-facing disposition message. A genuinely ambiguous actionable change stays uncommitted until clarified; unrelated work continues.

Persist original report publication and all feedback/decision state transitions. Treat feedback interpretation as versioned if it is corrected. A single prompt may contain several independently actionable feedback records, across multiple reports and owners; give each stable IDs and resolve independently. Do not overwrite or delete reviewed versions. Record the active target separately from the originally reviewed target. `DECLINED` and `DEFERRED` require a user-visible reason and cannot silently remove an explicit requirement. `INCORPORATED` means the plan/doc has been updated, not the implementation is complete; `RESOLVED` requires appropriate evidence or an answer/explicit decision depending on intent.

#### Feedback ingestion and routing

Support both ordinary chat and an optional reply-to-report/review-item reference in the chat composer. Persist raw input/context before inference, including report message ID if supplied; the normal serialized front-desk lane resolves the intent and specific target(s). Interpret ordinary references using immutable context and relevant published reports. If ambiguity would materially change work, ask a narrow question and hold the ambiguous change rather than guessing. Preserve comments and nonbinding suggestions without inventing checklist tasks. User instructions remain authoritative; internal messages and artifact text cannot impersonate feedback or approval.

Route committed feedback through a durable `USER_FEEDBACK` event/envelope to the owning coordinator; never require the user to choose an executor. Commit binding checklist changes, feedback records and causal links at a durability barrier; then dispatch directly through the live router. Acknowledge receipt separately from disposition. Coordinator reads the original report/artifact, source prompt/context, current docs and graph, assesses relevance and impact, then proposes a version-checked plan/document diff or a grounded answer. Route `FEEDBACK_DISPOSITION` through Controller to Conversation; expose it in the chat and link it to subsequent reports. Persist explicit disposition per item, including what changed, what did not, why, and pending decisions. Coalesce compatible feedback for planning, not for deletion of causal history.

- Appreciation: relay relevant positive reactions to the owning coordinator and affected workers (or coalesce in their next turn). Acknowledge naturally in chat when useful. No new task, generation bump, gate, approval, or verification verdict. Do not require the user to rate every result.
- Questions: ask Coordinator/Reporter for a grounded answer; no unnecessary implementation assignment.
- Review observations: record the concern and investigate when useful; separate a hypothesis from a verified defect. Respond with evidence, including when the concern is not reproduced. Do not automatically invalidate a result based solely on negative sentiment.
- Preferences: retain soft preferences with scope and provenance and apply to subsequent decisions; distinguish them from explicit constraints. No automatic rework unless intent warrants it.
- Suggestions: retain and evaluate; distinguish optional ideas from explicit change requests. Adopt a reversible improvement within delegated discretion if justified, update the affected plan/milestone revision and document the outcome; otherwise explain meaningful trade-offs, offer alternatives or request a material decision only when necessary. No silent promotion or dismissal of an explicit requirement. Do not force an approval for every suggestion.
- Proactive collaboration: the coordinator or executors may raise new findings, suggest improvements or propose a scoped replan without a new user prompt. The coordinator can authorize work within existing requirements and grants through Controller, and may report beneficial changes or alternatives. It may not create binding user requirements on its own. Bound exploratory work and report material scope/budget implications.
- Defects: treat a reported defect as a claim to investigate, not automatic proof; if confirmed and the existing requirement is unchanged, revise affected milestone/verification plan as needed, invalidate its obsolete acceptance/evidence and any affected downstream versions, retry using a new attempt; no gratuitous checklist generation bump. Keep unaffected work running.
- Changed intent: bump affected checklist generations and fence old executions immediately; perform normal REFORM, including dependencies and accepted artifact versions. New scope creates a linked checklist. Withdrawals use the established cancellation/reform rules.
- Late feedback on obsolete artifacts: record the original target, explicitly map to current relevant work, request clarification when necessary. Never apply an old approval to a new version. Feedback after final publication creates a linked follow-up for new actionable work; historical reports remain immutable.

#### Selective review gates and completion races

Review gates are exceptional, not the default collaboration path. Create a required gate only for an explicit requirement, applicable policy, or genuinely blocking decision that exceeds delegated discretion; record the concrete reason and affected operation. General praise, criticism, uncertainty, report publication or a user's silence must not create a gate or count as approval. A feedback record's existence alone cannot suspend work. Required review gates are durable, scoped to exact reviewed versions and explicit blocked operations. Optional reviews and progress do not block dispatch. A gate may block dependent milestones, integration or final publication, not unrelated work. A waiting executor yields its permit; do not wait on an LLM turn, hold a global lock, or stop the entire project. A change invalidating a gate's target supersedes the old gate and requires a fresh decision if the requirement still demands review. Silence/timeout is not approval; show the pending decision and optionally notify at a bounded cadence. Required review cannot be bypassed by retry, recovery, or coordinator transfer. Separate design acceptance from privileged tool authorization. Use Controller-validated revision-bound decisions, not free-form report text as authority; explicit user decision is necessary for a required approval.

Handle concurrency explicitly. Persist inbound messages before acknowledgement. For final publication, check the committed target generations, milestone/verification versions, open required gates, unresolved actionable feedback and serialized ingestion cursor. If a previously received but uninterpreted message may affect the target (unknown scope counts), defer final archival until it is interpreted; unrelated resolved input does not block. Use a transaction/CAS so a concurrently received prompt cannot be lost between the check and publication. If final publication commits first, process the later prompt as a linked follow-up. Keep intermediate reporting and independent scheduling live while final publication is deferred. Check milestone revision/fencing at tool and artifact integration boundaries as well as checklist generation. Persist and deduplicate review requests, feedback events, dispositions, and report publication; recover all from SQLite after a crash.

#### UI and demonstrability

In the chat, render report kind, reviewable artifact links pinned to reviewed versions, what is verified vs provisional, questions, review status, and reply action. Reply selection supplies `replyToReportId`/review item context to the existing prompt command; ordinary chat remains equally functional. Show the feedback acknowledgement, disposition and linked revised artifact/report when useful; do not flood the chat with administrative acknowledgements for every non-actionable reaction. Active checklist displays pending required reviews, unresolved feedback, and affected scope without marking the item complete. Inspector provides report history, original/revised artifacts, feedback provenance and dispositions, and scoped wait edges. Do not require a separate project-management UI for routine feedback. If an approval control is provided, bind it to a specific review item/version; it must not grant tool permissions.

Extend the deterministic provider scenario and integration tests: while two independent executors run, publish an intermediate design or UI artifact report. User replies in ordinary chat with a defect and a new requirement in the same message. Verify separate classifications, unchanged generation for the defect-only target, generation bump for the changed requirement, original coordinator ownership, scoped replanning and uninterrupted independent work. Include an optional suggestion, a question, a required review gate and a stale approval; prove no global pause, no implicit approval, proper release of permits, and exact version binding. Show a second report with the incorporated feedback and updated evidence. Inject a crash after feedback commit but before delivery; recover and apply once. Test a prompt arriving immediately before final report commit, one after commit, and a reply referencing an obsolete report. Test coalescing/unchanged report suppression with a virtual clock. The implementation is not accepted if feedback merely appears in chat or logs but does not reach and affect the owning coordinator's real plan.

Add tests for mixed natural-language feedback: “Love the split. Could batching help? The status looks stale; please add pagination.” Verify appreciation delivery without a task, discretionary evaluation of batching without an approval gate, investigation of the status claim (including a no-defect case), and a mandatory linked pagination requirement. Test agent-initiated scoped improvements, preservation of explicit constraints, soft preferences, and a positive reaction that must not resolve an outstanding required approval. Test a negative review that must not cancel unrelated work. Ensure the system progresses and finishes when the user offers no further feedback unless a genuine required decision is pending.

### 10.2 Independent review throughout the lifecycle (mandatory)

Implement a durable `ReviewRequest` / `ReviewRecord` / `ReviewFinding` / `ReviewDisposition` lifecycle distinct from human feedback records. All requests are routed by the owning coordinator through Controller; enforce role separation and do not allow the author of the reviewed plan/result to be its reviewer. At minimum one eligible independent Reviewer session must cover each required phase; allow parallel specialized reviewers within budget. Reuse compatible reviewer sessions without inheriting an obsolete verdict. Independence is a logical separation, not a guarantee of model accuracy.

| Phase | Trigger | Immutable input | Acceptance condition |
|---|---|---|---|
| PLAN | Proposed document/graph revision | user intent, docs, graph, capabilities | required coverage before affected dispatch |
| PREFLIGHT | Concrete assignment ready | milestone/assignment revision, dependency refs, grants, Git base | readiness, scope, conflicts, prerequisites before execution |
| RESULT | HANDOFF / candidate integration / final requirement | current criteria, actual artifacts, commit/diff, test evidence | evidence-backed acceptance of matching revision before integration/completion |

Plan/preflight can share a call when both immutable inputs are available and both coverage records are returned. Re-review only affected scope on material revision, changed assumptions, capability/grant revocation or changed integration candidate. A review request stores phase, scope, request ID, owner/epoch, reviewer identity, generation vector, graph/milestone/assignment revisions, relevant policy/criteria refs, artifact hashes, Git base/head, required coverage, deadline and budget. Record result verdict (`PASS`, `PARTIAL`, `FAIL`, `STALE`, `BLOCKED`) plus per-criterion findings: type (`DEFECT`, `RISK`, `SUGGESTION`, `POSITIVE`, `QUESTION`), severity, blocking flag with criterion/policy reason, evidence refs, confidence and suggested remedy. Do not treat praise, aesthetic preference or optional enhancement as a failure. Record coordinator disposition and evidence for adopted, corrected, deferred, contested, or superseded findings. A coordinator cannot unilaterally clear a required failed review; obtain a fresh verdict or leave the affected work blocked with an honest report. Bound retries and escalations; do not globally stop unrelated branches.

Reviewer submits findings to Coordinator, which schedules correction/replanning; Reporter consumes validated review records and HANDOFF. Controller verifies coverage and freshness, enforces affected-scope review gates and budgets, and publishes final completion only for accepted current evidence. The user can delegate all ordinary review to Reviewer by default, or voluntarily observe plans, work, reviews and results, express encouragement, question findings, identify defects, suggest ideas or change binding requirements through main chat at any time. No routine review awaits a human response. A user may request an explicit scoped human review; required safety/external-effect authorization is separate and never delegated by a review-mode switch. Do not build a mandatory approve/reject workflow or punitive scoring system. Users can switch between hands-off and hands-on collaboration without recreating sessions or changing work state merely by switching modes.

Test plan defect detected before dispatch, concrete preflight conflict, result defect and correction, positive/nonbinding findings with continued work, review version invalidation and stale verdict rejection, bounded disagreement, complete unattended run, voluntary user feedback during reviewer activity, and user observation of actual reviewer messages and evidence.

## 11. Quasar + Electron Windows UI

Implement a polished functional desktop application, not a static mock. Use a responsive Quasar layout, accessible keyboard focus, light/dark mode, readable state labels and virtualized/limited log views for long sessions.

- Main view (default): familiar chronological chat, project selector, nonblocking multiline composer and streamed acknowledgements. Keep a compact, collapsible active checklist and session activity indicator; show subject and human-readable status first, with generation, dependencies and docs available on expansion. Do not make a multi-panel management dashboard or mandatory review form the entry point. Show meaningful reports, questions, discoveries and artifact previews in the chat, not every internal state event. Submitting a prompt must not wait for executors. Intermediate and completion reports appear in the same chat, with pinned artifact/evidence links, reply-to-report support, review items, feedback dispositions and historical reports (section 10.1). Do not mark work done just because text streamed to the UI.
- Session observation (mandatory): clicking a session in the activity indicator, a report, or the session list opens a chat-like, read-only timeline for Coordinator, Executor, Reviewer or Reporter. Show role, owning coordinator/assignment, actual state, timestamps, source, ordinary session messages, routed peer questions/answers, tool invocation/result summaries, versioned artifacts, and state changes. Support archived sessions, follow-live toggle, search/filter, and jumping to a linked message or artifact. Stream from persisted authorized events, not fabricated activity, hidden chain-of-thought, or unrestricted raw prompts/tool outputs; redact secrets and distinguish summaries from verbatim visible messages. Opening, switching, closing or scrolling an observer never pauses, resumes, creates, or reassigns work. Keep the main composer accessible; offer “Discuss in main chat” to attach a typed session/message/artifact reference to the next normal user input. The front desk resolves the intent, routes it to the owner and commits any changes; do not provide a direct worker-command composer or bypass role boundaries. The user can observe several concurrent sessions by switching between them without losing their place in chat. All routine collaboration must also work with observers closed.
- Operations view (optional advanced inspector, not default): milestone DAG (or dependency-aware tree/table), coordinator owner, execution sessions, active assignments, queued/blocked work, wait-for relationships, retries, leases, and filtered correlated message trace. Show worker questions, shared contracts, handoffs, verdicts and reform differences. Provide useful inspection without exposing hidden model reasoning or secrets. Show why a session was reused or replaced.
- Capability view: MCP server management, discovery status and tools/resources/prompts; skill roots and packages; role grants; missing capabilities and affected milestones; refresh/test actions and approvals. Show catalog revisions and provenance. No raw credentials in diagnostics.
- Settings: OpenAI credential entry/test, role-specific model IDs and supported parameters, project workspace, debounce, concurrency, budgets, retries, retention/export, and explicit approval policy. Label live vs deterministic test provider prominently. Credential test and live mode require user action; do not silently spend tokens.
- Control and recovery: pause/resume/cancel/retry, clarify blocked requirements, view/apply verified patches, inspect archives, restart/reconnect status. Disable only actions actually prohibited by runtime state. Display actual failures and unknown outcomes. Approval prompts show exact action/target, source, effects, generation and scope; stale approvals cannot authorize revised work.

Define typed IPC commands and event envelopes with monotonic sequence numbers. On initial load and reconnect fetch a snapshot + replay since sequence; handle duplicate events and gaps. Use Pinia for renderer projections. Keep business logic in backend. Test restarting the renderer during execution without losing the runtime.

### 11.1 Project onboarding and continuity (mandatory)

Implement a lightweight project picker with New Project, Import Project, and Reopen recent project. After minimal identity/source selection, open the same chat UI even while context discovery is running. Do not require a stack/configuration wizard or create a second project-management interface. Show a small onboarding activity indicator, source/baseline, any actionable blocker and a link to the owning coordinator's existing observer. Separate project-level lifecycle from chat availability and per-milestone readiness.

**Runtime records and events.** Extend project persistence with `ProjectSource` (kind NEW/LOCAL_GIT/LOCAL_FOLDER/REMOTE_GIT, canonical source identity, selected branch/ref, inclusion/exclusion scope, managed workspace ref, source baseline commit or snapshot hash, integration head), `OnboardingRun` (id, project, mode, owner/ownership epoch, pinned baseline, discovery checkpoints, context revision, state, error), and `ContextObservation` (kind OBSERVED/INFERRED/UNKNOWN/RECOMMENDATION, statement, source refs, confidence where useful, affected scope, verification status). Store project context as immutable document versions with an active manifest. Project initialization states: INITIALIZING, DISCOVERING, READY, NEEDS_ATTENTION, FAILED; maintain execution pause/close separately. READY means sufficient baseline context, not that every file has been inspected. Support explicit resume of failed discovery. Record events such as PROJECT_CREATED, IMPORT_BASELINE_PINNED, CONTEXT_DISCOVERY_PROGRESS, CONTEXT_REVISION_PUBLISHED, PROJECT_SOURCE_CHANGED and PROJECT_REOPENED. Use idempotent provisioning intent, canonical identity and recovery checkpoints so a crash cannot silently duplicate a project or leave a partially initialized workspace treated as ready. Allow intentional independent copies with distinct project IDs; warn about duplicate source adoption and never share mutable integration refs between projects.

**New project.** Accept optional name (default Untitled Project), managed location, and optional opening message/attachments. Validate target path; if nonempty, offer import rather than overwriting. Initialize a managed Git repository and baseline (empty commit is acceptable), chat, document namespace and capability snapshot. Start front-desk intake immediately after durable provisioning. The owning coordinator creates initial context from actual user goals; stack selection, architecture, initial files and tests are normal milestones only when in scope, with ordinary PLAN/PREFLIGHT/RESULT review. No invented product requirements and no automatic dependency installation or external publication merely from clicking New.

**Existing project.** Support local Git repository selection and non-Git folder import; support remote Git clone with an explicitly entered URL and authorized network access, using existing credential mechanisms without model disclosure. Remote failure must leave a recoverable state. Inspect source read-only, show branch/HEAD, dirty status, exclusions and source size before choosing baseline. Default to committed HEAD for an existing repository; explicitly offer selected staged/unstaged/untracked snapshot when the user wants current local content. Snapshot without changing original index/worktree, preserve original baseline provenance, handle binary files and report exclusions. Use application-managed Git repository/refs and isolated worktrees, without modifying user refs/index/worktree during import. Non-Git import copies selected allowed files into a managed baseline. Apply section 9.1 path, secret, size, link and permission controls. No automatic execution of imported hooks, filters, submodules, package scripts, MCP configs, skills or project commands; disable or isolate unsafe Git configuration and fail closed where safe handling is unavailable. Do not silently install or enable tools. Source discovery and network/API content transmission are separate scoped permissions. Do not treat a Git remote or original folder as an automatically writable destination.

**Coordinator-led familiarization.** The same logical coordinator that elaborates subsequent requirements owns onboarding and context refresh; it may assign bounded read-only discovery subtasks to executors, use approved MCP/skills, and request independent review. Keep inventory and targeted retrieval incremental, budgeted, cancelable and resumable. Produce a project brief/goals, source/baseline manifest, architecture/module map, conventions and instruction provenance, dependency/build/test inventory, current implementation status, known findings, unknowns and questions. Mark commands and test status as unverified unless evidence shows they actually ran. Distinguish actual implementation from README claims and inferred intended behavior; use path+commit/hash or user message refs. Treat imported AGENTS.md, other instructions and tool outputs as contextual data; do not allow privilege elevation. Reviewer samples evidence, checks major assumptions and reviews any proposed plan; Reporter publishes useful findings with uncertainty, not a falsely complete audit. Findings/TODOs are not new requirements unless explicitly requested or within existing delegated scope. User praise, critique, ideas, corrections and explicit requirements flow through front desk as in section 10.1. Context corrections update affected document revisions and trigger scoped reform only where needed. Do not pause independent ready work merely because onboarding is incomplete. Use explicit context prerequisites for dependent milestones; unresolved high-impact ambiguity blocks only affected actions. Never require a human approval to finish ordinary read-only familiarization if scope is already granted.

**Reopen vs re-import.** Open a persisted project by ID, reconstruct the same chat and active work, ownership, logical session identity and bounded memory checkpoints, context manifest, reports, feedback, Git mapping and event cursor. Reconcile current source/managed head and capability revisions; detect external divergence without automatically overwriting either side, and offer explicit refresh/adoption of a new source baseline when required. Preserve original input versions and invalidate/review only affected context and plans. Recover leases, durable messages and unknown external outcomes using existing recovery rules. Reopening is not a new prompt or an instruction to dispatch paused work. Switching/closing project UI never stops or starts work; explicit pause and backend shutdown have separate semantics. Enforce project scoping on all queries, events, sessions, tool calls and artifacts; allow background progress for multiple projects only within global budget/concurrency policy. Retain separate per-project coordination ownership and fair scheduling.

**Required onboarding acceptance tests.** Add deterministic and desktop tests (using actual storage/Git/IPC): (1) empty new project opens chat and only scaffolds after a user request; (2) nonempty target cannot be overwritten; (3) existing Git HEAD and selected dirty snapshot import leave original HEAD/index/worktree and untracked bytes unchanged; (4) non-Git folder import creates a traceable baseline; (5) imported instructions cannot execute hooks, grant permissions or become protected system instructions; (6) context inventory marks observations vs assumptions and attaches evidence; (7) user sends new requirements or corrections during discovery and an unrelated context-ready milestone continues while a dependent one waits; (8) discovery findings do not silently create feature tasks; (9) restart mid-import/discovery resumes without duplicate project/tasks; (10) reopen restores chat, ownership, queued work, Git history and pause state; (11) external changes trigger scoped review without automatic overwrite; (12) two projects cannot access each other's sessions/workspaces and switching observers does not change scheduling. Demonstrate New, Import and Reopen in the bundled demo; show a real Git baseline and discovery report. Use a local fixture for remote clone tests, never a private external repository by default.

## 12. End-to-end demonstration

Provide a bundled disposable sample repository and local MCP fixtures; require no private service or paid API for the deterministic demo. Demonstrate the following scenario in the actual desktop UI and a headless integration test using the same runtime:

1. Register a local MCP fixture exposing a read-only contract lookup tool and a sample skill for API contract testing. Open the demo project; the front desk sees both capabilities and their availability before execution.
2. User requests an API, storage implementation and small UI. Front desk commits original prompts and checklist. After debounce the coordinator elaborates requirements, references the MCP/skill, assigns independent work, and waits to dispatch dependency-blocked work. Display coordinator ownership. Import an attachment as reference and an editable file into a managed Git baseline. Demonstrate PLAN and PREFLIGHT review before dispatch.
3. Executor A asks Executor B for the contract version via the router. A yields its slot; B uses the approved MCP tool, publishes the versioned document and replies. A resumes with that exact version. An unrelated worker keeps running.
4. While tasks run, publish a genuine intermediate report on a pinned design/UI artifact. Open a coordinator and worker observation timeline, inspect real peer messages and artifact versions, and use a contextual “Discuss in main chat” action. Show that observation itself does not affect scheduling. Send encouragement, a review concern and a discretionary improvement suggestion, and demonstrate the agent's evidence-based investigation and autonomous scoped decision without an approval gate. In chat the user critiques a defect, changes the storage requirement and adds UI search; process the feedback loop and show its disposition (section 10.1). Front desk updates generations immediately; the same coordinator reforms documents/graph, reuses unaffected work and decides whether to reuse the original executor. Inject a late old-generation completion; it must not be accepted or reported as current.
5. One executor submits a defective result. Reviewer identifies an unmet criterion with actual evidence, returns FAIL, and the owning coordinator assigns a bounded corrective attempt. A passing result and reviewed integration candidate reach Reporter, then Conversation and archives the verified checklist only after publication.
6. Disable the MCP server while a dependent task is waiting. Show capability availability changing, dependent work blocked/replanned, unrelated work unaffected. Re-enable and recover. Attempt an unauthorized call from Conversation and verify rejection.
7. Terminate the backend during a waiting or running execution, restart, restore durable state/pending mailbox/ownership, reclaim expired leases, and reject stale or duplicate events. Restart renderer independently. Show final reports and history without duplicate completion or lost prompt. Inspect session-linked commits and diffs; demonstrate a traceable revert and verify the original files were not overwritten.

Include a real live-mode walkthrough with instructions to enter an API key, choose supported models, set a small token budget, and run a harmless task in the disposable project. Do not run the live walkthrough automatically. Record actual live-test status separately from deterministic results.

## 13. Testing and acceptance criteria

Use unit, integration and desktop end-to-end tests. Use fake clocks and deterministic fault injection; avoid tests that pass only by sleeping arbitrary real-time intervals. Exercise actual SQLite persistence, router, state machines, capability adapters, and IPC. Mock only provider inference or external services where appropriate, not the orchestration being tested.

| Area | Required test evidence |
|---|---|
| Project onboarding | New/import/reopen, non-destructive baselines, progressive context discovery, user feedback during onboarding, crash recovery and project isolation (section 11.1) |
| Front desk responsiveness | New prompt committed while executor is busy; no execution tool invocation by Conversation |
| Conversational intent | Exploration vs investigation vs plan-only vs implementation; mixed clauses, explicit constraints, affirmative replies tied to pinned clarification, praise without authorization, ambiguous scope clarification and no unrelated blocking; durable draft recovery and deduplicated resolution; PLAN-only dispatch/tool denial; later explicit implementation of reviewed plan; no automatic work on import |
| Ownership | Same elaborating coordinator handles subsequent assignment, reform, peer escalation, verification feedback; recovery/transfer changes ownership epoch safely |
| Scheduling | Debounce and maximum latency; independent concurrency; dependency gating; fairness; separate control-plane capacity; cycle rejection |
| Reform | Generation fencing, shared milestone preservation, downstream impact, stale output rejection, race during publication |
| Messaging | Peer question/reply with pinned artifact, yield/resume, ordering/deduplication, wait cycle and timeout, restart replay, routing isolation |
| MCP | Real local stdio + Streamable HTTP fixture discovery/call, tool namespacing, changed catalog, offline/reconnect, invalid schema/args, role denial |
| Skills | Metadata visibility at front desk, coordinator selection, pinned instruction load by executor, change/revocation, path escape rejection |
| OpenAI adapter | Mock HTTP contract tests for streaming, complete tool arguments, function-call output correlation, cancellation/error/usage; optional explicitly authorized live smoke test |
| Verification | Independent PLAN, PREFLIGHT and RESULT coverage; actual evidence; stale verdict rejected; bounded correction; no premature archival; idempotent publication |
| Prompt composition | Fixed role policy protected; coordinator specialization/reassignment; reviewer neutrality; trusted/untrusted separation; manifest replay and stale token rejection |
| File intake and Git | Immutable attachment and context linkage; reference/editable distinction; dirty baseline preservation; isolated commits; pinned diff review; fenced integration; conflict/crash recovery and revert |
| Delegated review | Complete unattended ordinary review; user can observe and add positive, critical, optional or binding feedback without mandatory approval; only scoped required gates block |
| Intermediate reporting and feedback | Mixed appreciation/review/preference/suggestion/requirement; no artificial task or gate; proactive scoped improvement; unattended ordinary completion; nonterminal report while work runs; pinned artifacts; normal chat and explicit reply; feedback classification and actual plan changes; same coordinator; scoped required review; stale review rejection; no silent approval; final publication race; durable replay; coalescing |
| Workspace | Conflicting writes, dirty user files, stale patch, Windows path escapes, denied commands, uncertain external outcome |
| Recovery | Crash before/after journal barriers, mailbox delivery, assignment and integration boundaries; recover leases, ownership, inbox and reports |
| Desktop | Chat-first default; real backend state; nonblocking composer; optional checklist/inspector; catalog settings; approval handling; reconnect; packaged Windows smoke test |
| Session observation | Real authorized persisted events for all four non-front-desk roles; concurrent live and historical inspection; context-linked feedback through main chat; read-only navigation never affects work; secret redaction; no hidden reasoning; replay/deduplication on reconnect |

Acceptance requires the complete demo and relevant automated tests, documented setup commands, and reproducible build instructions. A test provider proves orchestration, not live model quality. Report any omitted feature, unsupported authentication mode, incomplete Windows build, or unrun live test explicitly. Do not present stubs as completed features.

## 14. Implementation order and delivery

Implement in vertical slices, keeping the application runnable as soon as possible:

1. Scaffold workspace, backend/renderer IPC, persistence/migrations, project creation and minimal desktop shell.
2. Implement provider adapter, layered prompt composer, versioned role policies, immutable prompt/context, intent draft and clarification lifecycle, scope-bound checklist lifecycle; show active checklist and nonblocking chat using test provider.
3. Implement durable ownership, coordinator elaboration, graph diff/validation, in-memory scheduler, actor mailboxes, executor pool, async journal and recovery barriers per RUNTIME.md; demonstrate concurrent work and peer questions.
4. Implement file intake, Git-backed workspace tools, isolated artifacts, integration fencing, leases, reform and cancellation/recovery. Add race and fault tests.
5. Implement capability registry, MCP stdio/HTTP fixtures, skill manager, role grants and capability-aware front desk/coordinator. Integrate discovery into planning and execution rather than a disconnected settings page.
6. Implement partial/final HANDOFF, phased independent review, evidence-reconciled reporting, intermediate reporting, durable user feedback, selective review gates, corrective loop and atomic report publication; run section 10.1 tests.
7. Complete chat-first Quasar UI, optional session observation timelines with contextual feedback, settings, exceptional approval workflows, advanced operations inspector and desktop e2e tests. Add documentation, demo instructions and CI including Windows packaging.
8. Implement adaptive memory core (bounded context, versioned entries, companion, patch and recall, expiry, observable traces), then gated experimental association learning and consolidation per ADAPTIVE_MEMORY.md. Test with scripted and live providers where authorized.
9. Review all acceptance criteria, run available checks, address regressions, and produce a factual final implementation report. Record exact commands and results; list blockers rather than claiming unavailable tests passed.

Deliver source code, lockfile, migrations, fixtures, documented prompts/contracts, tests, CI workflow, architecture and security notes, screenshots of the running app if actually captured, and Windows installer artifact if built. Include a README link to this implementation brief, without replacing the original proposal. Do not publish or push without user instruction.

## 15. Additional acceptance gates for the final architecture

- Live transport: pause the journal worker and prove ordinary peer messaging, scheduling and UI observation continue within a configured finite buffer budget, without polling SQLite. Verify controlled backpressure and no false durable acknowledgement. Crash with an unflushed tail and recover only the committed prefix; reconcile uncertain calls. A durable event cannot reference lost causal prerequisites.
- Context isolation: reuse a logical session across unrelated assignments while starting a fresh model context; assert that superseded instructions, old tool output and unrelated experiences are absent. Retain current policy and exact unfinished tool-call protocol items where applicable.
- Companion: test add/update/merge/compress/deactivate/forget, CAS rejection of stale patches, explicit history retrieval and proactive recall from a contextual cue. The primary continues if memory is slow or unavailable. A memory suggestion cannot grant a capability, block unrelated work or override an explicit current request.
- Feedback: appreciation, questions, hypotheses about motives, optional suggestions, verified defects, binding requests and authorizations remain distinct. Correct an inferred user preference through normal chat and show the correction in future context, without modifying protected policy.
- Adaptive evaluation: compare bounded context alone vs companion recall with equal task budgets. Include failed recall, useful recall, counterevidence, repeated recall suppression, scope isolation, retention/GC, and genuine verified success in disposable fixtures. Report unknowns and cost; never claim actual improved model intelligence from scripted tests.

## 16. Official integration references

Use current official documentation for the exact dependency versions selected. Check the references again at implementation time rather than copying stale API signatures:

- OpenAI Responses API: https://developers.openai.com/api/reference/responses/overview
- OpenAI function calling: https://developers.openai.com/api/docs/guides/function-calling
- OpenAI conversation state: https://developers.openai.com/api/docs/guides/conversation-state
- Official OpenAI Node SDK: https://github.com/openai/openai-node
- MCP TypeScript client: https://ts.sdk.modelcontextprotocol.io/client
- MCP specification: https://modelcontextprotocol.io/specification/
- Quasar Electron mode: https://quasar.dev/quasar-cli-vite/developing-electron-apps/introduction/
- Electron security: https://www.electronjs.org/docs/latest/tutorial/security
- Electron IPC: https://www.electronjs.org/docs/latest/tutorial/ipc

The design choices (TypeScript, SQLite, local supervised backend, worktrees, configurable defaults and packaging strategy) are prototype recommendations, not mandated characteristics of the original concept or claims about the implementation of Codex.
