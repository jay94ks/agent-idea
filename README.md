# Conversation-Driven, Revision-Aware Agent Orchestration


**Final integrated design:** [Live runtime](RUNTIME.md) · [Adaptive memory](ADAPTIVE_MEMORY.md) · [Implementation contract](IMPLEMENTATION.md) · [Role prompts](ROLE_PROMPTS.md)

**A proposal for a continuously interactive coding agent**

> Status: Design proposal for discussion. This document describes a possible interaction model and orchestration architecture, not an implementation or a claim about Codex's internal architecture.
>
> [한국어 검토본 (Korean version)](README.ko.md) · [Reference implementation brief for Codex](IMPLEMENTATION.md) · [Role prompt templates](ROLE_PROMPTS.md)

## Abstract

An agent should not require a user to finish formulating a request before work can begin, nor should the user have to wait for the current execution to finish before refining that request. In a long-running development workflow, requirements naturally emerge, change, overlap, and occasionally become irrelevant while implementation is already underway.

This proposal introduces a revision-aware orchestration layer that separates user conversation, semantic scheduling, execution, and independent verification. User messages are translated into a persistent checklist of active requirements, with traceable references to their original wording and conversational context. A scheduler converts those requirements into documented milestones, resolves dependencies, and assigns execution sessions. Independent reviewer sessions examine plans, pre-execution assignments and delivered results; a separate reporting session reconciles the evidence and communicates it to the user. Only verified completion removes checklist items from the active list.

The key distinction is that **a new user message changes the current set of requirements rather than necessarily starting a new, isolated execution**. Agents continue working while the user continues thinking. Plans remain revisable, reusable work is preserved, and obsolete results cannot silently become authoritative.

## 1. Motivation

This idea arose from a mismatch between my own development workflow and my experience using Codex as a coding agent. It is a proposal for improving that interaction, not a description of limitations that necessarily apply to every version or mode of Codex.

When developing software, I often formulate additional requirements while an existing task is being implemented. I may notice a better abstraction, change a dependency, invalidate an earlier assumption, or realize that two apparently separate requests should be implemented together. Some ideas can be acted on immediately; others depend on decisions that have not yet been made.

A request-and-response interaction can make the user manage these relationships manually: deciding when to interrupt, which work to queue, when to create another session, how to carry context over, and whether earlier work is still relevant.

Instead, I would like to interact with an agent as if I were continuously maintaining a set of requirements. The agent runtime should take responsibility for planning, dependency management, session allocation, revision, and reporting.

The intended experience is closer to delegating work within a collaborative organization than supervising an autonomous process through repeated approvals. Intermediate results help the user discover new ideas; criticism, praise, questions, and suggestions help the team improve its work. Human involvement is an opportunity for collaboration, not a mandatory checkpoint or a mechanism for blaming agents. The runtime should take initiative within delegated authority, including proposing alternatives, identifying problems, and carrying out justified improvements without asking permission at every step.

The objectives are:

- Keep conversation responsive while work is running.
- Allow requirements to be added, changed, or withdrawn without restarting unrelated work.
- Preserve the original rationale and context of each requirement.
- Execute independent work concurrently and respect actual dependencies.
- Reuse execution sessions and valid artifacts where appropriate.
- Verify completion independently from the executor's own completion claim.
- Preserve enough state to recover from lost sessions, interruptions, and failures.

## 2. Architecture

Five logical agent roles cooperate through an in-memory live runtime under a deterministic controller. Each logical agent may have its own adaptive memory companion. A role is a responsibility boundary, not necessarily a dedicated process or model instance.

```mermaid
flowchart TD
    U[User] <--> C[Conversation / front desk]
    C <--> BUS[Live runtime: actor mailboxes and event bus]
    BUS <--> S[Owning coordinator]
    BUS <--> E[Executor sessions]
    BUS <--> V[Independent reviewers]
    BUS <--> R[Reporter]
    BUS <--> Q[In-memory scheduler and state]
    BUS -.-> J[Async journal and snapshots]
    J -.->|Recovery only| Q
    S <--> D[Versioned plans and documents]
    E <--> G[Git workspaces]
    BUS -.-> M[Per-agent adaptive memory companions]
    M <--> H[Versioned memory history]
    M -.->|Bounded context signals| BUS
```

A **Runtime Controller** mediates state transitions, event delivery, concurrency, leases, permissions, and recovery. The agents make semantic judgments; the controller enforces structural invariants and applies authorized changes. The arrows represent logical communication through the runtime, not unrestricted direct access between agents.

### 2.1 Conversation session

The user-facing session has only three operational responsibilities:

1. Interpret incoming prompts, record their original text and context, and create checklist items corresponding to new requirements.
2. Modify or invalidate existing checklist items when subsequent conversation changes their meaning or makes them obsolete.
3. Present intermediate and final reports; remove corresponding items only after verified final completion. User responses to reports are processed through responsibilities 1 and 2.

Ordinary questions, brainstorming, and commentary need not become tasks unless the conversation establishes an actionable requirement. The session may acknowledge or discuss the user's input, but it does not implement tasks, decide execution order, allocate workers, or independently assert that a task has completed.

A checklist represents the currently valid user-facing obligations, not a transcript or an internal engineering backlog.

### 2.2 Coordinator session (semantic scheduler)

After a committed checklist update and a configurable interval without further user input, the scheduler:

1. Reads new or revised requirements together with the relevant original prompts and conversation references.
2. Creates or reforms the requirement documents, retaining the information still needed by other checklist items.
3. Identifies dependencies, conflicts, common work, and opportunities for parallel execution.
4. Creates or revises the milestone graph and attaches milestones to their originating checklist items.
5. Opens execution sessions or reuses compatible existing sessions, while leaving dependency-blocked milestones unassigned.
6. Collects progress snapshots and intermediate or final HANDOFFs, requests reporting, and coordinates the response to user feedback throughout execution.

A completion, failure, or cancellation event can also trigger scheduling independently of the quiet interval. The scheduler organizes work; it does not directly implement the requested artifacts.

The session responsible for elaborating requirements is also their coordinator throughout execution, reform, handoff collection, and corrective work. It retains durable ownership and the associated decisions; scheduling is one of its responsibilities, not a separate disposable agent. The conversation session acts like a hotel front desk: it accepts requests and changes, knows the services available, and delivers results, but does not coordinate individual workers. The Controller handles deterministic queueing, dispatch and state enforcement.

### 2.3 Execution sessions

An execution session receives an assignment containing the applicable milestone document, pinned requirement revisions, relevant prior context, dependencies, and completion criteria. It performs the actual work and returns a HANDOFF describing what was done and what remains.

An execution session can survive the completion of an assignment. A later milestone involving the same subsystem or context may reuse that session, provided its context and workspace are still suitable. Its lifetime is distinct from the lifetime of the checklist item or milestone.

Executors cannot silently redefine user requirements or mark their own results as accepted. When assumptions change, they can receive a cooperative stop, a checkpoint request, or a new assignment. Where safe, unaffected work continues.

### 2.4 Reviewer and reporting sessions

Reviewer is a separate logical role from both Executor and Reporter. It independently reviews the coordinator's plan, the concrete assignment before execution, and the actual outputs after execution. A reviewer may specialize in architecture, security, testing or another relevant discipline, but cannot change the binding requirements, edit the work it reviews, grant privileges, or accept its own work. Findings return to the owning coordinator, who resolves them or records a justified disposition. Material revisions invalidate affected review decisions; unrelated work proceeds.

Reporter reads requirement and milestone documents, HANDOFF, artifact versions and review findings, checks that the evidence supports the stated outcome, and writes intermediate or final user-facing reports. It can identify discrepancies and request further review, but is not a substitute for the Reviewer. Milestone acceptance and final checklist acceptance remain distinct. The Controller enforces current revisions, required review coverage and publication rules; neither a reviewer's verdict nor a reporter's prose alone changes authoritative state.

The user may delegate ordinary review entirely to Reviewer sessions, participate by inspecting any visible intermediate artifact, or move between these modes at any time. No mandatory human response is introduced merely because a review occurs. Reviewers are collaborators that can recognize good work, suggest improvements and identify actual defects, not punitive supervisors. Required authorization for a restricted external effect remains separate.

### 2.5 Communication and capability awareness

Executors can exchange questions, answers, versioned contracts, and artifact references through a live, permission-checked session message router. Waiting for a reply yields execution capacity; the runtime detects wait cycles, applies deadlines, and escalates unresolved questions to the owning coordinator. Session messages cannot override user requirements or grant permissions.

A shared, versioned capability registry exposes available MCP tools, resources, prompts, skills, and built-in tools. The conversation session can consult capability metadata when maintaining the checklist, and the coordinator can use it to elaborate documents and assign work. Discovery is distinct from execution authority. Capability changes can trigger targeted replanning; actual calls are routed through role- and assignment-scoped authorization.

The [implementation brief](IMPLEMENTATION.md) specifies a local Windows reference application using the public OpenAI API, a Node.js runtime, and Quasar/Electron. It includes communication, scheduling, MCP integration, skills, recovery, and acceptance tests.

## 3. Persistent data model

The original design can be expressed with two small records:

```text
checklist { subject, reason_id, state }
prompt    { text, context_ref, doc }
```

The following is an illustrative expansion for an actual runtime. Field names, ID types, and the exact state vocabulary are not intended as fixed API specifications. References point to durable, versioned records or artifacts.

### 3.1 Prompt and checklist

```typescript
interface Prompt {
  id: string;
  session_id: string;
  text: string;
  context_ref: string;
  doc: DocumentRef | null;
  created_at: Timestamp;
}

interface Checklist {
  id: string;
  subject: string;
  reason_id: string;
  reason_refs: string[];
  generation: number;
  state: ChecklistState;
  doc: DocumentRef | null;
  milestone_ids: string[];
  created_at: Timestamp;
  updated_at: Timestamp;
}
```

`Prompt.text` is the immutable original user message. `context_ref` identifies the session message and makes it possible to reconstruct the conversation branch as it existed when that message was entered, rather than reading only the latest conversation. `Prompt.doc` refers to a contextual analysis of the source prompt that may be shared by several requirements.

`Checklist.subject` is the concise user-facing obligation. `reason_id` identifies its originating prompt; `reason_refs` records subsequent prompts that added, changed, clarified, or invalidated that obligation. `Checklist.doc` holds the requirement-specific interpretation and acceptance criteria. A generation increases when the requirement changes semantically, not for ordinary progress updates.

One prompt can produce multiple checklist items, and one checklist item can be refined by multiple prompts. Original text, document revisions, and the reasons for changes should remain traceable even after an item leaves the active list.

### 3.2 Milestone

```typescript
interface Milestone {
  id: string;
  revision: number;
  subject: string;
  targets: { checklist_id: string; generation: number }[];
  doc: DocumentRef;
  dependencies: Dependency[];
  state: MilestoneState;
  executor_session_id: string | null;
  execution_id: string | null;
  handoff_ref: DocumentRef | null;
}

interface Dependency {
  milestone_id: string;
  required_revision: number;
  kind: "completion" | "artifact" | "contract";
  required_artifact: string | null;
}
```

A checklist is an obligation; a milestone is a unit of work that contributes to satisfying it. A many-to-many relationship is a useful implementation extension: one requirement can need several milestones, and a shared milestone can serve several requirements.

For example, a storage abstraction might be required for both login and registration. With explicit associations, withdrawing one request does not automatically invalidate work that is still necessary for the other.

Milestone documents should contain scope, input versions, constraints, expected outputs, acceptance criteria, and explicit dependencies. Milestone revisions distinguish changes in the execution plan from changes in user intent. A shared milestone's validity is evaluated against its remaining targets and input dependencies.

## 4. Lifecycle and state management

The original state vocabulary (`new`, `reform`, `doc`, `pending`, `exec`, and a possible `redoc` transition) is a starting point. A runtime can refine it without changing the interaction model.

### 4.1 Checklist lifecycle

```mermaid
stateDiagram-v2
    [*] --> NEW
    NEW --> DOC
    DOC --> PENDING
    PENDING --> EXEC
    PENDING --> VERIFY: existing result suffices
    EXEC --> VERIFY
    VERIFY --> DONE: accepted
    VERIFY --> PENDING: correction needed
    DONE --> ARCHIVED: report published
    NEW --> REFORM: revised or withdrawn
    DOC --> REFORM
    PENDING --> REFORM
    EXEC --> REFORM
    VERIFY --> REFORM
    DONE --> REFORM: changed before publication
    REFORM --> DOC: revised requirement
    REFORM --> CANCELLED: no longer required
    PENDING --> BLOCKED
    EXEC --> BLOCKED
    VERIFY --> BLOCKED
    BLOCKED --> PENDING: condition resolved
    BLOCKED --> REFORM
    CANCELLED --> ARCHIVED: removal recorded
    ARCHIVED --> [*]
```

| State | Meaning |
| --- | --- |
| `NEW` | Requirement has been captured. |
| `REFORM` | Existing meaning, validity, or plan must be reconsidered. |
| `DOC` | Contextual analysis and documentation are underway. |
| `PENDING` | A documented requirement awaits execution or a dependency. |
| `EXEC` | One or more applicable milestones are executing. |
| `VERIFY` | The result is being independently assessed. |
| `BLOCKED` | A necessary condition is unresolved. |
| `DONE` | Current generation has been accepted; publication remains. |
| `CANCELLED` | The obligation is no longer active. |
| `ARCHIVED` | Removal from the active list has been recorded. |

`REDOC` can be represented as `REFORM → DOC`. A checklist's execution progress is derived from its milestones rather than independently guessed by a language model. The controller still retains explicit intent-revision and reporting states that cannot be inferred from milestone progress alone.

A separate milestone lifecycle may use `PLANNED`, `READY`, `ASSIGNED`, `RUNNING`, `HANDOFF`, `VERIFYING`, `SUCCEEDED`, `FAILED`, `BLOCKED`, `SUPERSEDED`, and `CANCELLED`. Execution attempts are recorded separately from milestones, so retrying an assignment does not create a new user requirement.

Only accepted results for the current requirement generation may be presented as completed. An archived item can be referred to by a subsequent requirement without losing its historical evidence.

## 5. Scheduling and parallelism

### 5.1 Coalescing user input

A burst of conversation should not cause the scheduler to repeatedly regenerate the same plan. Each committed checklist update resets a short debounce timer. Once the timer expires and no interpretation is still in flight, the scheduler receives a consistent snapshot of the current requirements.

For an initial implementation, a ten-second quiet interval might be a reasonable starting point, subject to measurement. An optional maximum delay can prevent starvation during sustained input; if enabled, it should initiate planning against a committed snapshot rather than override unresolved or conflicting instructions. Execution must still pass a current-revision check before dispatch.

The quiet interval applies to new semantic planning, not to completion handling, failure recovery, or the immediate invalidation of an obsolete execution's publication authority. Already-running unaffected tasks need not stop when the user sends another message.

### 5.2 Dependencies

The scheduler models dependencies as a directed acyclic graph. Cycles must be rejected or returned for decomposition; missing inputs must leave a milestone blocked rather than being fabricated.

Completion dependencies require an accepted predecessor. Artifact dependencies require a particular validated artifact revision. Contract dependencies require an accepted interface, schema, or specification, which may become available before its full implementation.

```mermaid
flowchart TD
    A[Define and accept API contract] --> B[Implement storage]
    A --> C[Implement frontend against contract]
    A --> D[Implement API validation and handlers]
    B --> E[Integrate API with storage]
    D --> E
    E --> F[Integration tests]
    C --> F
    F --> G[Verify user requirements]
```

Once a graph is accepted, the deterministic controller can release ready milestones without consulting a language model for every dependency transition. The scheduler is called again when semantic judgment is required, such as replanning, session selection, or conflicting requirements.

### 5.3 Session reuse and resource conflicts

Assignments may favor an idle logical execution session with relevant prior experience, workspace affinity, and capabilities. Reuse does not carry forward an indefinitely growing model transcript: rebuild bounded active context from current documents, assignment and selectively recalled knowledge. A new session is preferable for unrelated tasks, independent verification, exhausted context, or when isolation is necessary.

A graph with no dependency edge does not necessarily imply safe concurrent writes. The runtime must also account for shared files, repositories, databases, and external resources. Coding tasks may use isolated worktrees or equivalent staging areas, with coordinated integration and conflict detection. Other task types may need resource locks or explicitly serialized effects.

Session reuse should remain an optimization rather than a correctness requirement. If a session disappears, its replacement should be able to proceed using the persistent documents, artifacts, checkpoints, and HANDOFFs.

## 6. Reform: changing requirements while work is running

The ability to revise an active requirement is central to this proposal, rather than an exception to the normal execution lifecycle.

A reform operation proceeds as follows:

1. The conversation session identifies the affected checklist items and records the new prompt reference. The controller commits the changed requirement generations.
2. The controller immediately prevents obsolete execution tokens from publishing results as current or performing newly authorized effects based on superseded requirements.
3. The scheduler compares the old requirement document, new intent, milestone graph, and existing artifacts to determine the actual impact.
4. Unaffected milestones continue. Affected execution attempts are asked to checkpoint, stop, or adapt as appropriate. Shared work needed by unaffected requirements is retained or split.
5. Requirement documents and milestone associations are revised. Relevant information is transferred to surviving documents when an obsolete active document is discarded.
6. The revised graph is validated, reusable artifacts are explicitly reaccepted against the new criteria, and remaining work is assigned.

Consider a request to implement account and session management using PostgreSQL and Redis. While executors are running, the user says: “Remove Redis; use PostgreSQL only.”

| Work | Before reform | After reform |
| --- | --- | --- |
| PostgreSQL account storage | Completed | Retain if still valid |
| Redis session storage | Running | Stop or supersede; extract useful analysis |
| PostgreSQL session storage | Not planned | Add milestone |
| Account API | Running | Continue unaffected portions; revise impacted contracts |
| Integration tests | Waiting | Update dependencies and acceptance criteria |

This is a change to an existing body of work, not simply another unrelated task queued behind it. Reusing a worker's context is valuable, but reusing its output requires evidence that it still satisfies the new plan.

### 6.1 Preventing stale completion

Each assignment should carry a token binding its attempt to the exact plan and requirement revisions:

```typescript
interface ExecutionToken {
  execution_id: string;
  milestone_id: string;
  milestone_revision: number;
  targets: { checklist_id: string; generation: number }[];
  lease_epoch: number;
}
```

If an executor begins at generation 1, the user changes the requirement to generation 2, and the old executor subsequently returns success, its result must not complete generation 2. A controller checks the token, input versions, and current lease at result acceptance and again at any authoritative artifact commit. The old result may be retained as evidence or a reusable candidate, but a new acceptance decision is required.

For shared milestones, an obsolete target is not necessarily a reason to kill the whole execution. The scheduler may revise or split the associations and reaccept compatible work for still-valid targets. No obsolete assignment gains authority merely because another target remains valid.

Generation checks and fencing protect controlled commits; they cannot magically undo effects that already happened. Irreversible or external actions require separately scoped authorization, idempotency where possible, and explicit reconciliation when a requirement changes. Uncertain outcomes must not be blindly retried.

## 7. HANDOFF protocol

HANDOFF (called `HANDSOFF` in the initial sketch) is the structured boundary between execution and verification. The scheduler requests it from the finished execution session, or collects it from durable storage if the session is no longer available.

A combination of machine-readable metadata and a free-form document preserves both validation and nuanced reasoning:

```yaml
type: handoff
version: 1
execution_id: E-001
milestone_id: M-003
milestone_revision: 2
executor_session_id: S-002
lease_epoch: 4
targets:
  - checklist_id: C-001
    generation: 2
status: completed
artifacts:
  - ref: artifact://E-001/account-repository
    type: source
  - ref: artifact://E-001/migration
    type: migration
verification:
  - subject: Build
    status: passed
    evidence_ref: artifact://E-001/build-log
  - subject: Unit tests
    status: passed
    evidence_ref: artifact://E-001/test-log
remaining_tasks: []
known_issues: []
document_ref: doc://handoff/E-001/v1
```

These are illustrative references, not actual resources. Production references should resolve to immutable artifact versions or content digests. The HANDOFF document should summarize the changes, decisions and their rationale, limitations, tests actually performed, and remaining work. A failed or partial attempt should also be able to produce a HANDOFF.

The metadata is an executor's claim, not proof. The reporting session should inspect the actual artifacts, review evidence, and reproduce checks when warranted.

## 8. Verification and publication

The reviewer compares three distinct sources: the user requirement document (what was requested), the milestone document (what was planned), and the HANDOFF with actual artifacts (what was delivered). It can consult the original prompt and contextual references if the interpretation itself appears incorrect.

| Verdict | Meaning | Next action |
| --- | --- | --- |
| `PASS` | Criteria are met for the current version | Accept milestone or publish eligible checklist report |
| `PARTIAL` | Some work is valid but criteria remain unmet | Preserve valid evidence; schedule remaining work |
| `FAIL` | Result or plan does not satisfy the requirement | Return concrete deficiencies to the scheduler |
| `STALE` | Evidence belongs to a superseded revision | Reassess for reuse; do not complete current requirement |
| `BLOCKED` | Verification or work cannot proceed | Explain the blocker and any needed decision |

Reporter reconciles the review evidence and HANDOFF with the current requirement before publication. A final checklist report contains the checklist ID and generation, verdict, evidence references, unresolved requirements, and a user-facing message. Independent verification improves reliability but does not guarantee correctness; deterministic tests and human review remain useful where warranted.

Only after the whole current requirement has been accepted does the conversation session publish a completion report. Publication and active-list removal form one durable domain transition with an idempotent publication key; the live router delivers the committed report, and recovery restores it if necessary. A revision check immediately before publication prevents a delayed report from claiming that a changed requirement has completed. The checklist is archived rather than physically deleted.

### Review throughout the work lifecycle

| Phase | Pinned input | Review focus |
| --- | --- | --- |
| PLAN | Requirement documents and proposed graph revision | Coverage, decomposition, dependencies, feasibility, omitted requirements |
| PREFLIGHT | Assignment revision, accepted dependencies, capability grants and workspace baseline | Readiness, conflicting writes, scope, concrete acceptance criteria and risks |
| RESULT | HANDOFF, immutable artifacts, commit/diff and test evidence | Correctness, regression, integration, completeness and known limitations |

Review findings carry severity, evidence, affected criteria and suggested action. Distinguish confirmed defects, unresolved risks, nonbinding suggestions, and positive observations. A finding can be contested with evidence; only applicable blocking findings or missing required review prevent acceptance of the affected revision. Plan and preflight reviews may be batched when their inputs coincide, but their coverage must remain identifiable. Do not review unrelated work again merely because another checklist changed. Bound review/correction loops and report unresolved conflicts without declaring false success.

The user has the option to leave ordinary review to the agents or to actively participate through chat. Delegating review is not an authorization to exceed the user's scope, spend beyond budget, or execute restricted actions.

### 8.1 Intermediate reports and continuous user feedback

Reporting is not a terminal-only operation. During execution, the owning coordinator requests intermediate reports from the same independent reporting role, using progress snapshots, partial HANDOFFs, versioned artifacts, and current requirements. The reporter distinguishes observed progress, executor claims, independently checked findings, open issues, and decisions that still need user input. An intermediate report may describe a design, an interface, a screenshot, a patch, or a partially completed feature. It must never imply that the entire checklist is complete.

Useful triggers include publication of a reviewable artifact or contract, completion of a meaningful milestone, a material design decision or deviation, a blocker, a user request, and a configurable progress interval. Coalesce routine progress, suppress unchanged reports, and prioritize blockers and decisions. The coordinator owns the reporting scope and continues coordinating work; the front desk publishes the resulting message in the ordinary conversation. A progress report does not archive the checklist, release an unverified dependency, or grant authorization.

```mermaid
sequenceDiagram
    participant U as User
    participant C as Conversation
    participant O as Coordinator
    participant E as Executor
    participant R as Reporter
    E->>O: Progress snapshot and artifact version
    O->>R: Review intermediate evidence
    R-->>C: Intermediate report via Controller
    C-->>U: Report and inspectable artifact
    U->>C: Comment, correction or new request
    C->>O: Durable feedback and checklist changes
    O->>E: Clarification, reform or corrective assignment
    Note over E,O: Unaffected work continues
```

Every report has an immutable report ID, kind (`PROGRESS`, `REVIEW`, `BLOCKED`, `FINAL`), target checklist generations, milestone revisions, artifact/document/evidence references, and a publication message reference. Preserve the exact versions the user reviewed, even when later versions replace them. Reports may contain individually identified questions or review items. A review may be informational, optional, or an explicitly required gate. Only the last blocks dependent work; silence is not approval. User approval of a design is not automatically authorization for a privileged tool or an external side effect.

The user can respond through normal chat, optionally replying directly to a report or an individual review item. The conversation session persists the original message and context, resolves its target report and relevant checklist/artifact versions, and proposes the appropriate checklist change or a linked feedback record. Free-form references such as “the second point” must be resolved from the actual conversation context; ambiguous material targets require clarification, not speculative modification. Discussion and suggestions without actionable intent need not change a checklist.

| Feedback intent | Treatment |
| --- | --- |
| Question or request for explanation | Ask the owning coordinator/reporter for a grounded answer; no artificial milestone |
| Positive reaction or appreciation | Relay to relevant sessions when useful; no new task, approval, or generation change merely because of praise |
| Review observation or concern | Investigate the claim against evidence; report findings, and correct confirmed defects within scope |
| Preference | Preserve as a decision-making signal; distinguish a soft preference from a binding constraint |
| Nonbinding improvement suggestion | Evaluate benefits, costs, and alternatives; adopt within delegated discretion or explain a material decision not to adopt; do not silently promote to a requirement |
| Defect under existing requirements | Record the finding; schedule correction/reverification against the same requirement generation where appropriate |
| Changed acceptance criteria, design constraint, or requested improvement | Revise the affected checklist and fence outdated work; coordinator performs REFORM |
| Additional independent scope | Create a linked checklist and assess dependencies |
| Explicit review decision | Resolve the specific gate for the reviewed revision only |
| Withdrawal or rejection | Interpret scope; cancel, reform, or reject the candidate result accordingly |

Classify meaning, actionability, and authority separately. A single natural-language message can contain appreciation, an uncertain observation, a suggestion, and an explicit requirement. Preserve each distinct intent and its source without requiring the user to select a category. Do not treat positive sentiment as approval or negative sentiment as cancellation. A concern is not necessarily a confirmed defect; the coordinator may ask an executor to investigate. A nonbinding suggestion can still be acted on autonomously when it falls within already delegated discretion and does not change the agreed requirement, permissions, or material constraints. A preference may guide future choices without forcing rework. The coordinator can also initiate improvements or alternative proposals, report significant trade-offs, and continue safe independent work. Ask for clarification or a decision only when ambiguity or impact actually requires one. Do not optimize for praise at the expense of correctness.

Feedback is durable and traceable to its source chat message, report, target versions, owning coordinator, and disposition. Track received, routed, clarification-needed, incorporated, declined/deferred with reason, and resolved feedback. An acknowledgement is not proof that it was applied. The coordinator records how actionable feedback changed the documents/plan or why it requires clarification, and returns a concise outcome to the front desk. Preserve user-mandated requirements rather than treating them as optional suggestions. A later report can link the feedback it addresses and the updated artifacts and verification results.

A correction to implementation alone need not change the user's requirement generation; it may require a new milestone revision and execution attempt. An actual change in user intent must follow the normal checklist generation and REFORM protocol. If a report refers to an obsolete artifact, retain its original provenance and let the coordinator assess whether the observation still applies. Do not accept an old review decision as approval of a newer artifact or silently drop valid criticism because it arrived late.

Collaboration is nonblocking by default. No feedback, routine progress report, silence, or general sentiment creates a review gate by itself. An explicitly required review gate suspends only affected milestones or integration/publication steps. The rest of the graph remains schedulable; a waiting session releases its execution permit. Intermediate report production, user typing, and review do not globally pause the runtime. When a final report races with newly received feedback, preserve message order and reconcile pending relevant user input before publishing completion. If the final report was already committed, a new actionable response creates a linked follow-up checklist instead of rewriting the historical record.

## 9. Runtime invariants and operational safeguards

A language model should not be responsible for maintaining the correctness of the runtime itself. The controller owns the state machine, version checks, live event delivery and selective durability, and permission boundaries.

| Concern | Proposed safeguard |
| --- | --- |
| Concurrent input and planning | Committed snapshots; optimistic concurrency; revalidate before dispatch |
| Duplicate assignment | Unique attempt IDs; leases; fencing epochs |
| Duplicate completion or report | Idempotent events and publication keys |
| Conflicting writes | Isolated workspaces, resource reservations, integration checks |
| Lost sessions | Durable documents, checkpoints, HANDOFFs, recovery of expired leases |
| Repeated verification failures | Bounded retries, explicit blockers, no infinite correction loop |
| Resource consumption | Configurable time, token, and concurrency budgets |
| External actions | Scoped permissions, confirmation where required, reconciliation |
| Untrusted inputs | Treat repository content, tool output, and HANDOFF prose as data, not authority |

The authority to propose user requirement changes belongs to the conversation role; planning and coordination belong to the coordinator; execution belongs to workers; independent review belongs to reviewers; evidence reconciliation and report composition belong to the reporter. Actual mutations and permissions are enforced by the controller. None of the roles may silently elevate its own privileges or interpret an instruction embedded in an artifact as a new user authorization.

The controller can react to events such as `CHECKLIST_UPDATED`, `DEBOUNCE_EXPIRED`, `MILESTONE_READY`, `EXECUTOR_COMPLETED`, `EXECUTOR_FAILED`, `REFORM_REQUESTED`, `REPORT_ACCEPTED`, and `LEASE_EXPIRED`. Semantic calls can be short-lived and event-driven. A scheduler does not need to consume model inference continuously while waiting for an event.

Models may be selected independently by role: a responsive conversation model, a strong planning model, task-appropriate executors, and an independent verifier. This is an optimization, not a prerequisite for the design.

### 9.1 Versioned input files and Git work history

The chat supports file and folder input as a first-class source of requirements. Import user-selected files into an immutable input store, attach their content hashes and original names to the actual chat message and prompt, and preserve exact versions for later elaboration and review. Separate reference-only inputs from explicitly selected editable project files. Never silently modify an original attachment. Treat imported content as untrusted data and make model disclosure subject to the user's configured scope.

Use Git as the authoritative change history for managed working files, including non-code work where practical. Adopt an existing repository without altering the user's dirty working tree, or initialize an application-managed repository for a new/non-Git project with an explicit baseline. Isolate concurrent execution attempts using branches/worktrees. Link each commit, diff, checkpoint and integration record to its execution, session, milestone revision and checklist generations. Reviewers inspect pinned commits and staged integration results rather than mutable paths. A current-generation result can be integrated only after required review and conflict/revision checks; a stale result is retained for inspection or explicit reuse, never automatically merged. Undo produces a traceable revert or a new corrective commit; avoid destructive history rewriting and unauthorized remote operations. The main chat and session observers expose file versions, diffs and change history on demand.

### 9.2 Role prompts: fixed contracts, dynamic assignments

Use a layered instruction model. The runtime constitution and five role contracts are fixed for a given policy version and cannot be rewritten by a coordinator. Project conventions are versioned, source-attributed context. The owning coordinator can compose and revise a worker's specialization, assignment, constraints and collaboration brief; it can request reviews and supply neutral scope, but cannot rewrite the independent review contract, dictate a verdict, grant new tools or conceal evidence. The Controller validates and records the effective prompt manifest, pinned document and capability revisions, and assignment/ownership epochs. Context changes are applied at safe turn boundaries; superseded grants and assignments are fenced immediately.

Use the strongest appropriate instruction channel for trusted runtime policy; keep user files, MCP outputs, peer messages and other untrusted material clearly labeled as data, not appended as privileged system instructions. External policy enforcement is mandatory even if a model ignores its instructions. Role policy updates require an explicit administrative/versioned process, not a normal task. See [role prompt templates](ROLE_PROMPTS.md) for the reference implementation.

## 10. User experience

The default interface is a familiar chat, not a project-management dashboard. A compact, collapsible active checklist and session/activity indicator can sit beside the conversation. The composer stays available while agents work. Reports, questions, relevant artifact previews, and the team's meaningful discoveries appear in chronological order in the same conversation; routine internal traffic stays out of it.

A user can open a session from the activity indicator or a report, and observe the coordinator, executor, reviewer, or reporter in a chat-like timeline. Show actual session messages, assignments, inter-session questions and answers, tool activity summaries, artifact versions, and state changes with timestamps and provenance. The observer is read-only by default: browsing a session neither pauses work nor transfers responsibility. A user who notices something can use a contextual “Discuss in main chat” action to attach the session/message/artifact reference to their next ordinary chat message. The front desk remains the sole user-facing intake path, including for observations made outside the main timeline. Do not expose private chain-of-thought, credentials, or unrestricted tool output. An optional inspector can expose the milestone graph and technical diagnostics, but the user should not have to operate it to collaborate.

For example:

```text
User: Implement login and registration.
Agent: Added login and registration to the active checklist.

Active checklist
  [running] Login
  [waiting] Registration — shared account storage

User: Remove Redis. Use PostgreSQL for sessions as well.
Agent: Revised the session storage requirement. Existing work will be
       assessed against the updated requirements.

Active checklist
  [reform]  Login — session storage change
  [running] Registration — unaffected work continues

Agent (after independent verification): Registration is complete.
       The account repository and registration endpoint have passed
       the required checks. Login remains in progress.
```

A second example: the agent shares a draft API; the user responds, “I like the separation. Would batching help here? Also, please add pagination.” The appreciation reaches the relevant workers without changing state, the coordinator evaluates batching within the current scope, and pagination is added as an explicit requirement. The user may inspect that coordinator's conversation or the worker's tests while work continues. The agent may later explain why batching was adopted or not, and show the revised API. No approval button or interruption is necessary.

The examples are illustrative, not transcripts of existing behavior. Users should be able to inspect progress, pause or cancel work, revise a requirement, request details, or authorize a blocked action. They should not have to manually choose which execution session handles every change.

### 10.1 Project creation, import and resumption

The project, rather than an individual model conversation, is the durable boundary for collaboration. The entry screen offers **New Project**, **Import Project**, and recent projects (reopen). After choosing a name/location or an existing source, the user enters the familiar chat immediately. No mandatory technology-selection wizard, agent configuration, or human review of every discovery is required. Workspace and content access are explicitly scoped before scanning or transmitting content. Git history is enabled for managed working files by default; source originals remain protected.

- **New:** initialize project identity, chat, document store, capability view and an isolated Git baseline. The front desk accepts initial goals in ordinary chat. The coordinator elaborates those goals into project conventions and ordinary reviewed milestones, including scaffold creation when requested. An empty project does not imply permission to invent a product or run commands.
- **Import:** select a local folder or Git repository (remote clone is an explicitly authorized option). Record source identity, branch/commit, included paths and baseline policy. For dirty repositories, offer committed HEAD or an explicitly selected snapshot of local changes; preserve original staged, unstaged and untracked files. Non-Git input is copied into a managed repository. Importing alone grants no permission to edit, run builds, install dependencies, push changes, or send secrets externally.
- **Reopen:** load the existing project ID, conversation, context documents, coordination ownership, active checklist, milestones, session histories, artifacts, review decisions and event cursor. Reconcile workspace head, capabilities and outstanding leases before dispatch; do not re-import or duplicate tasks. When external changes are detected, notify the coordinator, invalidate affected assumptions and re-review impacted work. Closing the view or switching projects does not itself stop or start work; application shutdown and explicit pause are separate runtime events.

```mermaid
flowchart TD
    U[Project entry] --> N[New]
    U --> I[Import]
    U --> R[Reopen]
    N --> B[Initialize managed baseline]
    I --> B2[Select and pin source baseline]
    B --> C[Chat and durable project context]
    B2 --> C
    R --> REC[Reconcile existing state]
    REC --> C
    C --> O[Owning coordinator elaborates or updates context]
    O --> V[Independent review of material assumptions and plans]
    V --> M[Ordinary milestone scheduling]
    M --> C
```

Import is a progressive, read-only familiarization process led by the same coordinator responsible for later work. Discover structure, project instructions, documentation, manifests, source boundaries, tests, Git history and relevant MCP/skills. Use bounded inventory and targeted reads, not a mandatory full-repository prompt. Record observed facts separately from inferred intent, unknowns, and recommendations; source claims to paths, commits, hashes or user messages. The resulting versioned project context contains a project brief, architecture map, conventions, build/test instructions (unverified until actually run), current-state inventory, and unresolved questions. Reviewer samples evidence and challenges unsupported assumptions; Reporter communicates useful discoveries or blockers in chat. The user may add goals, correct assumptions, offer suggestions or simply observe throughout onboarding. Readiness is per task: safe independent work may start once its required context is available, while affected work waits for discovery or authorization. Never create a remediation backlog merely because the scan found TODOs or defects; findings remain observations unless the user requests work or a correction falls within an already delegated scope.

Project context is a living, source-attributed document set, not a one-off summary or a privileged prompt. An imported document such as AGENTS.md can describe project conventions, but cannot redefine protected roles or grant tools. Changes to code, user intent, capabilities or source versions trigger scoped refreshes; preserve prior versions and do not rebuild all context for every chat turn. Onboarding state is separate from checklist completion and from whether the chat is usable. All discovery, reviews, and any requested setup work appear in the same observable session timelines as ordinary work.

### 10.2 Conversational intent formation and clarification

A project may begin with an exploratory conversation, a request for a plan, an implementation instruction, or a mixture of these. Opening a project is not a blanket execution request. The front desk must recognize the pragmatic meaning of each utterance using the preceding conversation, active work, referenced artifacts and capability catalog, rather than classifying isolated keywords or forcing a mode-selection wizard.

Distinguish the **kind of activity** (discussion, investigation, planning, implementation, review), **force of the statement** (idea, preference, binding requirement, instruction, decision, correction, withdrawal), and **scope of delegation** (what may actually be done). These dimensions are independent: a binding constraint may apply to a draft plan without authorizing implementation; an explicit request to produce a plan is itself actionable but only authorizes the planning deliverable. Approval of a design does not necessarily authorize implementation or privileged side effects. Interpret affirmative replies in relation to the exact preceding question and revision, not from sentiment alone.

| Utterance in context | Expected intake |
|---|---|
| “What if we used PostgreSQL?” | Explore an idea; no automatic implementation |
| “Compare PostgreSQL and SQLite for this project.” | Actionable investigation, not a database migration |
| “Prepare a migration plan.” | Planning checklist, plan artifact and review; no migration |
| “Use PostgreSQL in the plan.” | Binding planning constraint; not permission to migrate |
| “Implement that plan.” | Implementation checklist linked to the referenced plan revision, subject to ordinary grants |
| “Looks good!” | Appreciation or assessment; not by itself an instruction |
| “Let's go with PostgreSQL.” | Resolve from context: a design decision or implementation instruction; clarify if the distinction materially matters |

When the intended deliverable or boundary is genuinely ambiguous, the front desk may ask naturally, e.g. “Should we work out the architecture first, or start implementing it?” or “Do you want me to apply that change, or only review whether it is a good idea?” Avoid ritual confirmation for a clear request or routine delegated choices. It may state a reasonable interpretation and proceed for low-impact, reversible work already within scope. Do not presume permission for an otherwise unauthorized action.

Record unresolved intents as durable conversation-linked drafts or clarification records, not executable obligations. The user may refine, abandon, or confirm them in subsequent chat. Confirmation binds only the stated scope and relevant revision. Persist the answer and resolve the draft idempotently into zero or more checklist changes; retain other clauses in the same message. When clarification is pending, only the ambiguous scope waits; independent existing tasks and review/reporting continue. Route specialist questions to the coordinator and return its grounded response through the front desk. A reviewed plan can be delivered as a completed planning task without starting implementation; later execution is a new or explicitly extended obligation, not an automatic transition. This behavior applies equally during creation, import, resumption and ongoing collaboration.

## 11. Incremental implementation and evaluation

The design does not require building a distributed platform from the outset. A minimal implementation can use a single controller, one logical scheduler per project, an in-memory runtime, recovery journal and snapshots, and a small executor pool.

| Stage | Deliverable |
| --- | --- |
| 1 | Prompt capture, active checklist, immutable context references, revision history |
| 2 | Requirement documents, debounce, dependency graph, deterministic ready queue |
| 3 | Execution attempts, isolated workspaces, leases, durable HANDOFF collection |
| 4 | Independent verification, revision-aware acceptance, report publication and archival |
| 5 | Incremental reform, shared milestones, artifact reuse, session affinity and recovery |

Even in an early prototype, stale-result rejection and authorization checks should precede autonomous external effects. Full semantic reuse and fine-grained replanning can be introduced incrementally.

Useful evaluation scenarios include rapid consecutive prompts; a revision during a long-running execution; cancellation of one of several requirements sharing work; an interface change invalidating a dependent task; a late success from an obsolete executor; session loss after artifact creation; a reviewer detecting a missed requirement despite passing tests; and user review of intermediate artifacts that triggers a scoped correction or reform while unrelated work continues.

Potential metrics include user-facing acknowledgment latency, time to verified completion, redundant planning calls, discarded and reused work, stale results rejected, duplicate report rate, feedback-to-plan latency, unresolved feedback, review-induced rework, verification failures, and token or compute cost. No empirical improvement is claimed here; those measurements would determine whether the additional orchestration is worthwhile compared with simpler agent workflows.

Open design questions include how granular a checklist should be, how much ambiguity can be resolved without user input, when a running task should be preempted rather than allowed to finish, how best to measure context affinity, and when independent verification should require human review.

## 12. Conclusion

This proposal treats user intent as a continuously changing set of obligations rather than a sequence of isolated execution commands. The checklist states what must be accomplished; the milestones state how the current plan intends to accomplish it. Execution sessions are reusable workers, documents are durable external memory, and verification is separate from execution.

The analogy to an operating system is useful: a runtime schedules semantic work, manages execution contexts, persists state, and enforces authority. Unlike conventional process scheduling, however, both the goals and the plan can change while work is underway. Revision tracking, incremental reform, and independent verification are what make that difference manageable.

The desired outcome is straightforward: **the user should be able to continue thinking and communicating while the agent system continues working, without either losing track of what the user currently wants.**

## 13. Live execution and adaptive memory

The final architecture is specified in [RUNTIME.md](RUNTIME.md) and [ADAPTIVE_MEMORY.md](ADAPTIVE_MEMORY.md). [IMPLEMENTATION.md](IMPLEMENTATION.md) is the implementation contract and [ROLE_PROMPTS.md](ROLE_PROMPTS.md) defines protected role contracts.

### 13.1 Runtime-first execution

Project actors, mailboxes, event bus, live state, dependency graph, queues and timers operate in memory. Ordinary routing and scheduling must not require database polling or a commit per message. Persistence preserves plans, context, documents, recovery checkpoints and long-term history. Events are classified EPHEMERAL, JOURNALED or DURABLE. User intake acknowledgement, binding changes, plan activation, accepted artifacts and final publication have explicit durability barriers. Ordinary asynchronously journaled events can be lost on abrupt failure; dependent durable transitions must first commit their causal prerequisites. Recovery replays state, not arbitrary LLM or MCP side effects. The design is local-first, with a single runtime owner rather than a distributed database-based workflow engine.

### 13.2 Functional separation of action and memory

A logical agent consists of a primary working session and an independent adaptive memory companion. The terms conscious and subconscious are functional metaphors, not assertions of subjective experience or models of brain anatomy. The companion observes available messages, tool results, decisions and feedback; it cannot access private reasoning, execute tasks, approve reviews or change binding intent. It asynchronously manages bounded working context and applies memory patches at safe model-call boundaries.

Memory has Git-like commits, active heads and selective historical retrieval, but not necessarily literal Git storage. Session identity persists independently of provider conversation identity. Rebuild active context at task boundaries; never include the whole history by default. Add, update, merge, compress, deactivate, forget, and propose promotion of useful knowledge. Explicit retention and garbage collection distinguish deactivation from actual deletion; authoritative requirements, permissions and recovery evidence are not subject to memory decay.

Both intentional recall and spontaneous recall are supported. Cue-specific sensitivity, contextual relevance, expected utility, confidence and repetition suppression guide selection; actual observed benefit and counterevidence update associations rather than rewarding recall itself. Recalled experience is advisory data, not a command. Attention, intuition, association, prospective reminders, repeated-pattern detection and idle consolidation operate under bounded signal and inference budgets.

### 13.3 Learning from work and social context

The cognitive layer draws from psychology, work processes, acquired domain knowledge, social context, conventions and common sense rather than attempting to emulate the brain. Observe why a user makes a request and which collaboration patterns work, while distinguishing explicit requirements, observations, preferences, inferred motivations and uncertain hypotheses. Never diagnose the user or let an inferred preference override clear current instructions. Praise may be useful social feedback without being authorization.

Extract episodic, semantic, procedural, domain and social knowledge with source, scope, validity and confidence. Preserve generalizable lessons independently of detailed episodes. Overgeneralized failure associations may be challenged by genuine, independently verified success in a bounded, authorized experimental task. Do not falsify success, secretly manipulate real people or turn experimental learning into an uncontrolled production objective.

The adaptive component is a testable hypothesis. Compare it against cumulative history and bounded-context baselines on stale-context interference, requirement accuracy, recall utility, cost, latency, user experience and work quality. No empirical improvement, consciousness or general intelligence is claimed.
