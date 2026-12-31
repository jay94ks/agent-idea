# Conversation-Driven, Revision-Aware Agent Orchestration

**A collaborative agent runtime with live execution and adaptive context** · Design revision 1.4

[한국어](README.ko.md) · [Implementation](IMPLEMENTATION.md) · [Runtime](RUNTIME.md) · [Role prompts](ROLE_PROMPTS.md) · [Adaptive memory](ADAPTIVE_MEMORY.md)

> This is a reference architecture proposal motivated by practical coding-agent use. It is not a description of Codex internals, a released application, or evidence of cognitive improvements.

## Motivation

Software development rarely begins with a complete, immutable specification. Users think while work progresses: they refine requests, question design decisions, notice defects in intermediate artifacts, offer ideas, and sometimes simply express satisfaction. A collaborative agent should handle these interactions without requiring the user to stop existing work, restart a session, or explicitly control every internal step.

The proposal combines three separable architectural layers: an organization of cooperating agents, an event-driven execution runtime, and adaptive working context. The objective is not to maximize parallelism, reviews or model calls. It is to make useful progress on the user's current intent while retaining enough context to work coherently and enough evidence to verify results.

## Organizational model

| Role | Responsibility |
|---|---|
| Conversation | Front desk: understand intent, maintain checklist, communicate validated reports |
| Coordinator | Elaborate requirements, own the work, plan, coordinate, reform and delegate |
| Executor | Produce real artifacts and collaborate with other practitioners |
| Reviewer | Independently assess required planning, readiness and result evidence |
| Reporter | Reconcile evidence and communicate useful intermediate and final outcomes |
| Runtime Controller (not an LLM role) | Enforce transitions, permissions, routing, resource and recovery rules |

The hotel analogy is intentional: the front desk knows what services are available but does not perform the work. The person who elaborates a request into an actionable plan remains accountable for coordinating it. Reviewers improve quality; they are not punitive supervisors. The user can delegate ordinary review entirely or observe and participate whenever useful.

```mermaid
flowchart TD
    U[User / chat] <--> C[Conversation]
    C <--> S[Owning coordinator]
    S <--> E1[Executor A]
    S <--> E2[Executor B]
    E1 <--> E2
    S <--> V[Independent reviewer]
    S --> R[Reporter]
    V --> R
    R --> C
```

A user message may be an exploration, a plan request, an implementation instruction, a binding constraint, a correction, a suggestion or simply a positive reaction. These can coexist within one message. A natural clarification is appropriate when the distinction materially changes the deliverable; routine work should not require a mode switch or a human approval at every step. A plan-only request delivers a plan rather than silently authorizing implementation.

The original prompt and its message context explain why a checklist exists. The checklist expresses the current user obligation; the coordinator converts it into versioned documents and milestones with dependencies. Related work can run in parallel. A change to the requirement produces a scoped reform of the plan; old attempts cannot quietly satisfy new generations. Intermediate reports are invitations to collaborate, not mandatory gates. Praise does not create work. Suggestions can be considered on their merits; explicit requirements are not downgraded into optional ideas.

A small reversible edit should not cost the same number of reviews as a security-sensitive migration. The design uses risk-based execution tiers, combined review where appropriate, and bounded review disagreements. Small edits can be promoted to a higher tier when broader scope is discovered. Integration conflicts are handled as actual assigned work: an executor resolves them in a candidate branch, an independent reviewer verifies the candidate, and the controller publishes only accepted current results. This preserves role boundaries without leaving responsibility unassigned. A per-target integration queue serializes candidate publication and review without serializing implementation. The MVP has one logical Coordinator per project; live ownership transfer and workstream partition follow in Phase 2.

## Runtime model

```mermaid
flowchart LR
    A[Role actors / mailboxes] <--> B[Live event bus and router]
    B <--> S[In-memory scheduler and project state]
    B <--> UI[Chat and session observation]
    B -.-> J[Journal writer]
    J --> P[(Recovery journal and snapshots)]
    P -.->|Recovery| S
    A <--> T[Authorized tools / MCP / skills]
    T <--> G[Git workspaces]
    S <--> D[Versioned documents]
```

Normal scheduling and peer messages use live memory rather than treating a database as a queue. Persistence preserves important state, recoverable history and long-term knowledge. Some commitments still need an explicit durability boundary; asynchronous events may have an unflushed tail on crash. This is a responsive local runtime, not a hard-real-time guarantee or exactly-once external-effect promise.

Peer agents can exchange questions, answers, contract versions and evidence. Waiting for a peer should release scarce model capacity. MCP and skill discovery inform intake and planning; knowing that a capability exists does not grant permission to invoke it. Source files arrive through scoped attachments or project import; original inputs are preserved, and changes are attributable through Git worktrees, commits and reviewable integration candidates.

## Adaptive context

Long-lived identity should not imply an indefinitely accumulating conversation. Old decisions, discredited approaches and obsolete requirements may contaminate the current task even when compressed into summaries. The hypothesis is that a bounded working context, selective recall and forgetting can improve task coherence.

Each logical primary role can have an independently scheduled memory companion. The primary performs the work. The companion observes authorized messages, tool outputs, decisions, artifacts and feedback, and maintains relevant memories without reading hidden reasoning. These are functional analogies to conscious and nonconscious processing, not claims about biological brains or subjective experience.

```mermaid
flowchart LR
    P[Primary: work and judgment] --> O[Observable experience]
    O --> M[Memory companion]
    M <--> H[Versioned memory history]
    M --> X[Advisory recall and context updates]
    D[Current authoritative documents] --> C[Bounded context composer]
    X --> C
    C --> P
```

Memory is logically Git-like: current HEAD, historical versions, selective retrieval, compression and retention-aware forgetting. Work history records what changed; memory history records what was learned. Important project requirements remain in authoritative records rather than relying on fallible memory summaries. A fresh working context may retain a stable cacheable prompt prefix without inheriting obsolete history.

Recall can be intentional or spontaneous: the primary may search for an experience, or the companion may notice a relevant cue and supply a source-attributed reminder at a safe boundary. Sensitivity is cue-specific and separate from relevance, confidence, utility, retention and repetition suppression. Recall is advisory, not a new instruction. Memory can preserve domain knowledge, work procedures, social context, professional norms and user preferences, while distinguishing observed evidence from hypotheses about motives. Corrective experiences and counterexamples may help revise overgeneralized lessons; genuine success must be distinguished from fabricated positive feedback. These mechanisms require controlled evaluation before making claims about improved cognition or performance.

## Interaction example

1. The user imports an existing repository and requests an API change. The front desk records the request; the owner progressively learns the codebase and delegates scoped work.
2. Two executors work concurrently and share a versioned API contract. A reviewer independently checks evidence. The user receives an intermediate report and opens a session timeline to inspect the actual activity.
3. The user says: “The layout looks good. Could we use column filters instead? Also, the status toggle must work.” The system distinguishes appreciation, a discretionary idea and a binding requirement rather than treating all three as identical commands.
4. The coordinator reforms only affected work and retains valid changes. If competing implementations conflict, an integration executor resolves the combined candidate and a reviewer checks it.
5. The reporter explains actual verified outcomes, remaining work and tradeoffs. The user continues chatting during execution, or leaves ordinary review to the agents.

## Implementation and verification strategy

The proposed reference application uses the public OpenAI API, TypeScript/Node.js, Quasar and Electron on Windows, with SQLite recovery and Git workspaces. The first release focuses on a working chat-oriented orchestration loop, live model adapter, scoped revision control, review and local capability integration. Advanced resilience, adaptive memory and packaged distribution follow in a second phase. A deterministic provider exercises the real runtime without paid inference; live tests are separately authorized and reported. The experiment should compare quality, time, model calls, cost, stale-context errors and user effort rather than assume the architecture is better.

Start with [IMPLEMENTATION.md §14](IMPLEMENTATION.md#14-implementation-phases-and-delivery). A release gate is not satisfied by scaffolding or mock UI. See the actual implementation contract for phase-specific acceptance criteria.

## Document ownership

This README and the Korean overview are explanatory, not normative. The detailed contracts have distinct responsibilities:

| Specification | Subject |
|---|---|
| [RUNTIME.md](RUNTIME.md) | Runtime state, scheduling, messages, integration, ownership, review policies, durability and recovery |
| [ROLE_PROMPTS.md](ROLE_PROMPTS.md) | Role authority, protected prompts and cache-friendly composition |
| [ADAPTIVE_MEMORY.md](ADAPTIVE_MEMORY.md) | Context lifetime, memory, recall, retention and evaluation |
| [IMPLEMENTATION.md](IMPLEMENTATION.md) | Technology, application flows, modules, phase gates and cross-domain tests |

## Revision 1.4 audit notes

The adversarial audit prioritizes a small testable runtime kernel: direct safety control, effect dispatch boundaries, explicit host trust modes, one canonical intent contract, shared budget admission, bounded resource waits, scoped integration fairness and evidence-based delivery. Phase 1 is divided into four executable slices, beginning with headless kernel tests. Advanced memory provenance and ownership cutover remain Phase 2. See the owner specifications; these are design changes, not verified implementation results.

## Conclusion

The objective is an agent organization that can work independently, collaborate naturally with a user, and improve its use of relevant experience without indefinite context accumulation. The reference implementation and measured experiments, not the proposal alone, will determine which parts of this design are worthwhile.
