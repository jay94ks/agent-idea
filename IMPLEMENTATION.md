# Implementation brief for Codex

**Reference implementation of conversation-driven, revision-aware agent orchestration**

> Audience: Codex or another autonomous coding agent working in this repository. Read [the design proposal](README.md), this brief, [live runtime](RUNTIME.md), [adaptive memory](ADAPTIVE_MEMORY.md), and [role prompt templates](ROLE_PROMPTS.md) before editing. This document is an implementation contract for a working prototype, not a description of Codex internals. The application must use the public OpenAI API; do not depend on undocumented ChatGPT/Codex endpoints or a ChatGPT subscription for API access.

## 1. Assignment

### Normative boundaries (SSOT)

| Document | Exclusive normative responsibility |
|---|---|
| [README.md](README.md) / [README.ko.md](README.ko.md) | Motivation, overview, illustrative usage; non-normative |
| [RUNTIME.md](RUNTIME.md) | State, messaging, scheduling, ownership, risk gates, integration, durability, recovery |
| [ADAPTIVE_MEMORY.md](ADAPTIVE_MEMORY.md) | Context lifetime, memory, recall, retention, cognitive experiments and evaluation |
| [ROLE_PROMPTS.md](ROLE_PROMPTS.md) | Role authority, prompt composition/templates, canonical role proposal and intake DTOs |
| This document | Technology, interfaces, intake/feedback/onboarding application flows, UI, phased delivery and cross-domain acceptance |

Use the owner document for its topic; links are references, not copies of normative rules. Resolve actual conflicts in the owner document and update references before implementation. Phase requirements here determine *when* a feature must be delivered; the owner document determines *how* it behaves once enabled. Review this document and relevant owner sections incrementally, not all documents on every agent turn. English is canonical; the Korean README is an overview, not a second contract.


Build a runnable, local-first Windows desktop application demonstrating the proposal end to end. Implement the actual runtime, model integration, scheduling, inter-session communication, MCP and skill discovery, workspace tools, independent verification, and graphical interface. Do not substitute a UI mock, a single chat loop, a fixed scripted workflow, or a collection of placeholder classes for the runtime.

Implement project creation, import, progressive familiarization and resumption as specified in section 11.1, using the same runtime and role sessions. The primary interaction must be a continuously usable conversation: the user can add, change, or withdraw requirements, inspect intermediate reports and provide review feedback while independent executor sessions are already working. The conversation session maintains the checklist; the same coordinator that elaborates the requirements owns their plan and coordinates milestones throughout execution; executors perform work; independent reviewers examine plans, assignments and results; a separate reporter reconciles evidence and communicates outcomes. All five are logical primary roles with role-specific tools and bounded active context; independently scheduled companions are introduced in Phase 2. They share versioned documents and communicate through a live in-memory runtime; do not concatenate complete transcripts or make the database the message broker.

Use English for repository documentation, default UI labels, public interfaces and code identifiers. Accept user messages and produce reports in the user's language. The prototype must be usable with an API key supplied by the user, and fully demonstrable without a key using a deterministic test provider. The test provider must be clearly labeled; it is not the implementation of live inference.

### Execution instructions for the coding agent

- Inspect existing files first. Preserve the proposal and unrelated changes. Maintain `docs/IMPLEMENTATION_STATUS.md` with milestones, decisions, tests, and open problems. Use `AGENTS.md` for repository-specific instructions if useful; keep it distinct from the runtime's user-installed skills.
- Choose mutually compatible stable dependency versions using official documentation, commit a lockfile, and record actual versions. Prefer simple libraries and a modular monolith. Do not split this into independent deployable services or introduce Redis, Kubernetes, or an external broker.
- Implement vertical slices in the order in section 14, only for the explicitly requested phase. Run relevant tests after each slice; continue until that phase’s acceptance criteria are met or an actual environmental blocker is documented. Do not stop at scaffold generation.
- Do not silently weaken the architecture to make tests pass. Where a decision is unspecified, select the least complex option that preserves the invariants, record it in `docs/DECISIONS.md`, and proceed. Do not fabricate API calls, test output, build success, or release artifacts.
- Do not publish packages, push commits, create remote repositories, install untrusted MCP servers, or run billable live API tests without appropriate authorization. No credentials in repository files or reports.

### Architecture references

Implement the runtime mechanics in [RUNTIME.md](RUNTIME.md), role boundaries and cache-friendly composition in [ROLE_PROMPTS.md](ROLE_PROMPTS.md), and bounded context plus Phase 2 companion behavior in [ADAPTIVE_MEMORY.md](ADAPTIVE_MEMORY.md). Do not implement competing legacy mechanisms. Phase gates are in §14.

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

Use a workspace package manager (prefer pnpm if compatible with the selected Quasar version). Root commands must include `dev`, `build`, `typecheck`, `lint`, `test`, `test:integration`, `test:e2e`, `demo`, and in Phase 2 `build:win`. Document prerequisites, Git availability, native module handling, and exact Windows commands. In Phase 2, package an unsigned Windows x64 installer using Quasar Electron mode and electron-builder (NSIS is a suitable default). Use a Windows CI runner to build and smoke-test the packaged application. Never claim that Windows packaging succeeded if it has not run successfully.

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
    BUS <--> MEM[Adaptive memory companions - Phase 2]
    MEM -.-> DB
    B <--> REG[Capability registry and tool gateway]
    REG <--> MCP[MCP servers]
    REG <--> SK[Skill packages]
    REG <--> WS[Isolated workspaces]
    B <--> API[OpenAI Responses API]
```

The renderer does not possess API keys, raw database access, Node filesystem APIs, an arbitrary shell interface, or direct MCP connections. Use Electron main as a trusted IPC bridge. Run `apps/backend` as a supervised **independent Node.js LTS child process** using a pinned supported Node version shared by headless tests and packaged backend. Electron main and renderer must not load the SQLite native module. Prefer built-in `node:sqlite` if supported by the selected pinned Node and required features; otherwise build a compatible SQLite binding for that standalone Node ABI only. Keep blocking DB operations in a persistence worker within the backend. Record Node/Electron/SQLite versions, ABI, pnpm build approvals, reproducible Windows install and child-process supervision in `docs/DECISIONS.md` before implementation of storage. Phase 2 installer must include or explicitly provision the compatible backend Node executable and dependencies, with no hidden reliance on a developer's PATH. Test actual backend startup, SQLite open/write/reopen, crash supervision and clean shutdown on Windows; headless and desktop use the same backend. For the prototype, use an inherited, private IPC channel; do not expose an unauthenticated localhost HTTP service. If a local HTTP or WebSocket adapter is needed later, require per-launch authentication, bind loopback only, validate origin/host, and document the threat model.

The backend is the sole authority over domain state. It owns the scheduler loop, provider requests, persistence, execution leases, and tool dispatch. Sessions are logical agent contexts, not necessarily OS processes. Tool execution or MCP stdio processes may be separate child processes. The renderer subscribes to ordered state changes; its state is a projection, not the source of truth.

## 4. Domain model and persistence

Implement migrations and typed repositories. Use transactional SQLite writes (WAL, foreign keys, busy handling) and immutable document versions. Use UTC timestamps; use a monotonic clock for live deadlines and persist wall-clock deadlines for recovery. Store all data beneath a configurable application data directory, not the source checkout. Keep large artifacts outside the database with content hashes and durable references. Persist only data required for recovery; redact secrets.

Logical data inventory, not a requirement for separate physical tables or classes. Implement only fields needed for the current phase. MemoryEntry/Commit/Patch and RecallSignal/Outcome are Phase 2; RuntimeSnapshot compaction metadata is Phase 2. Related records may share a typed aggregate or journal projection. Avoid empty shells for later phases:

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
| CoordinationOwnership | project, coordinator session ID, ownership epoch, owned checklist/milestone refs, planning revision; transfer history and live scope partition in Phase 2 |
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

Implement domain lifecycle and runtime persistence according to [RUNTIME.md §§2–5](RUNTIME.md#2-command-and-event-semantics). The data inventory above is illustrative; runtime state and transition definitions are authoritative there.

## 5. Model adapter and role contracts

Implement a provider-independent interface, with `OpenAIResponsesProvider` and `ScriptedTestProvider`:

```ts
interface ModelProvider {
  runTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}
```

Use the official OpenAI SDK and Responses API in live mode. Configure the model ID and supported reasoning settings independently for each role; let the user select available models. Do not hardcode a speculative model ID or assume every model supports every parameter. Stream response events, collect structured function calls, validate their completed arguments, dispatch through the runtime, and send correlated tool outputs back using the API's actual call IDs. Preserve required output items when replaying a stateless turn. Never execute partial streamed arguments. Handle incomplete responses, refusals, rate limits, network errors and invalid output explicitly.

Use the context lifecycle in [ADAPTIVE_MEMORY.md §3](ADAPTIVE_MEMORY.md#3-context-construction-and-forgetting) and prompt assembly in [ROLE_PROMPTS.md §1](ROLE_PROMPTS.md#1-prompt-composition-and-authority). Implement context reset and stable prefix in Phase 1 even without a companion. Prefer `store: false` where supported, and document actual provider retention and opt-in remote persistence. Never share a mutable provider conversation across roles.

Use the canonical tool profile and dynamic read-only status projection contracts in [ROLE_PROMPTS.md §§1,3](ROLE_PROMPTS.md#1-prompt-composition-and-authority). Implement the structured `IntakeProposal`, `PlanProposal`, `ReviewVerdict` and `AssignmentBrief` schemas in [ROLE_PROMPTS.md §8](ROLE_PROMPTS.md#8-dynamic-assignment-schema-illustrative-typescript) in `packages/contracts` as schema-validated function tools or structured outputs for proposals and verdicts. A final natural-language reply is not a state mutation. Every tool call is validated for role, project, execution, generation, capability, and budget. Set limits on tool calls, tokens, time and concurrent requests. Persist usage and estimated costs only if a valid user-provided or documented pricing table is available; otherwise show tokens, not invented monetary figures.

### 5.1 Conversation session

Implement the [Conversation contract](ROLE_PROMPTS.md#3-conversation--front-desk). Use an ordered ingestion lane; persist arriving input even while interpreting prior input. Commit proposals against expected conversation/checklist revision and rebase on conflict. Keep composer available.

#### Intent formation, bounded clarification and execution scope (mandatory)

Implement only the canonical `IntakeProposal`, `IntentClause`, `IntentRelation` and `AcceptedIntentGroup` contract in [ROLE_PROMPTS.md §8](ROLE_PROMPTS.md#8-dynamic-assignment-schema-illustrative-typescript). No second `IntakeDecision` type, alternate force enum or independently generated authorization. Preserve exact source, activity, communicative intent, normative force, requested scope and delegation evidence. Apply related clauses as an atomic group, independent groups separately, and route ambiguity to clarification. Persist `IntentDraft`/`ClarificationRecord` with ID, project/conversation, source group refs, candidate interpretations, affected scope, pinned target versions, chat question ref, status (`OPEN`, `RESOLVED`, `SUPERSEDED`, `WITHDRAWN`), resolution prompt ref and resulting checklist refs. Open drafts are not READY obligations. Resolve once with current versions and idempotency. A stale answer cannot silently authorize changed work. Store non-actionable input without inventing work.

When ambiguity materially changes the requested deliverable, existing obligations, write scope or authority, ask a targeted natural-language question (e.g. “Do you want a plan only, or should we implement it too?”). Do not ask merely because a request is broad, expressed casually or lacks a low-risk delegated implementation detail. A clear instruction proceeds without a separate confirmation turn; safe reversible choices within existing authorization can proceed under a stated assumption. For specialist questions the front desk may route a durable inquiry to the owning coordinator, receive a grounded answer and clarify with the user only where still necessary. A pending clarification holds only the ambiguous new/affected scope. Unrelated checklist changes, workers, independent reviews and reports continue. Apply [RUNTIME.md §5.1](RUNTIME.md#51-safety-control-and-external-effect-boundary) immediately at input/control admission, before LLM interpretation; do not silently rewrite a committed requirement. A new unconfirmed idea does not automatically fence already authorized work.

A PLAN-only checklist may create a versioned planning artifact, perform authorized read-only investigation and request PLAN review; its acceptance criteria concern the plan itself. It cannot dispatch implementation, edits to target files, migration or installation merely because the plan passes review. Controller must enforce the declared scope at dispatch and tool invocation, not rely solely on prompt wording. If the user later requests implementation, create or explicitly extend a checklist referencing the exact plan revision and review it against current context before dispatch. Planning documents may be written to the managed document store. A plan approved as satisfactory is distinct from an instruction to implement and from privileged tool authorization. Apply this intake contract identically during onboarding, import, reopen and ordinary chat.

### 5.2–5.6 Role integration

Use actual versioned prompt resources from [ROLE_PROMPTS.md](ROLE_PROMPTS.md). Implement role-specific tool schemas and manifest composition; enforce permissions in Controller. Coordinator documents contain source refs, current requirements, exclusions, constraints, applicable capability/skill refs, assumptions and acceptance criteria. Graph edits are revisioned proposals. Executor can submit HANDOFF with completion, avoiding a redundant request; on lost session reconstruct from actual evidence or mark partial. Reviewer and Reporter consume typed phase coverage and evidence; see runtime review policy and §10. Assignment briefs use the role specification's schema. Do not implement a parallel prompt or role policy here.

## 6. Inter-session communication (mandatory)

Implement the live message router defined in [RUNTIME.md §2](RUNTIME.md#2-command-and-event-semantics). This is a first-class runtime feature, not simply an array of chat messages. It must support logical peer-to-peer executor communication, scheduler-to-executor control, execution-to-scheduler handoff, reviewer requests/verdicts, reporter requests and asynchronous reports to the conversation. The agents must not invoke each other recursively as synchronous model tools or open raw network connections to each other.

Use the runtime `SessionEnvelope` schema; extend payloads with versioned document/artifact references and validate per message kind.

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

Apply the routing, ordering, waits, cancellation, durability and recovery rules in [RUNTIME.md §§2–5](RUNTIME.md#2-command-and-event-semantics).

Demonstrate actual message exchange: executor A asks executor B a question, B publishes an interface document and replies; A resumes with that exact version. Both histories and the correlated message trace must be inspectable. Also test a timeout and a wait cycle.

## 7. Scheduling and reform

Implement [RUNTIME.md §3](RUNTIME.md#3-scheduler), including tiers, review budgets, phase-appropriate ownership and integration. Dependency types are completion, artifact and contract. Contract/artifact edges require an explicitly accepted pinned version. On reform compute affected checklist generations, graph diff, downstream contract/artifact impact, active attempt fences and reusable evidence. Preserve unaffected milestones and implement the explicit REANCHOR/carry-forward protocol in RUNTIME.md §3, including shared target vectors, fresh fenced tokens, independent compatibility coverage and checkpoint/HANDOFF reuse. Implement adaptive debounce, group-wide correction budgets, and staged durability per the runtime owner specification. Distinguish cancellation of obsolete work from a new attempt. Expose these changes in chat and optional observation.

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

Implement real client connections using the official MCP TypeScript SDK. Support local stdio servers in Phase 1 and Streamable HTTP servers in Phase 2; legacy SSE is optional and must be labeled. Use the selected SDK version's actual connection, capability negotiation, pagination, notifications and close APIs. Expose supported tools and, where advertised, resources and prompts. Distinguish protocol capabilities from individual tool availability.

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

Provide bounded built-in file and Git tools, structured argv, explicit cwd, sanitized environment, output caps, timeouts and cancellation. Canonicalize and constrain paths (Windows drive/UNC, reparse points, junctions, symlinks, alternate streams); prevent link traversal and race-prone path substitution where feasible, reject unsupported paths. Apply the effect and disclosure contracts in [RUNTIME.md §5](RUNTIME.md#5-recovery-and-external-effects).

**Execution policy (Phase 1):** `RESTRICTED` is the default: no arbitrary shell, repository scripts, hooks, executable skill scripts, untrusted stdio MCP or imported build/test code. Permit only vetted built-in operations and fixed trusted fixtures/helpers with bounded inputs; disable Git hooks and unsafe external filters/drivers/configuration for managed operations. A successful static or fixture check is not proof of running a real project test. `TRUSTED_HOST_EXECUTION` is an explicit per-project user opt-in for approved commands/MCP under the host OS identity; show the risk that even an ordinary build may read or modify user data, app DB, refs, credentials or contact networks outside mediation. Do not assert strong host containment, egress denial, or Controller-exclusive ref integrity in this mode. Keep renderer/backend and credentials separated, use sanitized env, short roots, supervised children and bounded cancellation, but recognize these as mitigations, not a sandbox. Detect unexpected ref/data changes when feasible and halt/reconcile; never claim detection is complete. No automatic approval from repository/model text. Revocation denies new mediated launches, not all effects from existing processes. For stronger isolation a future separately validated adapter needs an actual distinct security boundary (restricted OS identity/ACL or VM/container with explicit filesystem/network policy); Windows Job Objects alone are lifecycle/resource tools. Do not make implementing a full Windows sandbox a Phase 1 condition. Test rejection in RESTRICTED and demonstrate/document limits in TRUSTED_HOST_EXECUTION with disposable fixtures.

For Git targets, create distinct worktrees/branches from recorded baselines; require explicit user selection of workspace and preserve dirty files. Non-Git targets use staged copies or serialized scoped writes. Persist checkpoints, patches and actual tool evidence. Restrict Reviewer and Reporter to inspecting immutable artifacts and running authorized tests in a disposable verification workspace under the same execution mode. Independent evidence may require trusted-host opt-in; otherwise report unverified checks honestly. Test commands can themselves execute arbitrary code: apply the same command policy. Avoid executing untrusted code outside an explicit trust boundary.

Use Electron `contextIsolation: true`, `nodeIntegration: false`, sandboxed renderer where compatible, narrow typed preload IPC, sender validation, CSP, no remote navigation, no arbitrary IPC bridge, and escaped/sanitized Markdown. External URLs open only through validated user action. Store API keys and MCP credentials in OS-backed secure storage (Electron safeStorage on Windows or an equivalent); never return secrets to renderer, log them, or include them in model context. If secure storage unavailable, use ephemeral session credentials rather than plaintext fallback. Scope application data permissions and redact sensitive content from export by default. Document that model requests send selected content to OpenAI and remote MCP calls send approved arguments to the configured server. No undisclosed telemetry.

### 9.1 File intake and Git-backed work history (mandatory)

Support attach-file and attach-folder in chat through Electron's trusted native file picker and drag/drop routed via the trusted bridge. Capture only user-selected files. Persist a chat message and immutable input manifest before semantic ingestion; include original display name, size, MIME, content hash, source message/prompt/context refs, and scope (REFERENCE or EDITABLE_IMPORT). Handle duplicate content, large files via bounded streaming/chunking, missing source, cancellation, path traversal, archive expansion limits, binary content and Windows path/reparse edge cases. Do not silently upload an entire folder or send all file contents to the model; expose metadata to Conversation and Coordinator, retrieve only relevant permitted content, and explicitly disclose model/MCP transmission. Store immutable bytes outside SQLite. Never edit the imported original. Replacing an attachment creates a new revision linked to the old one, not an overwrite. A user can inspect and download the original and produced artifact separately.

Support an explicitly selected existing Git repository and an application-managed Git repository for non-Git files/folders. Preserve the original worktree including staged, unstaged and untracked user changes; never silently stash, reset, clean, amend or overwrite. If selected dirty/untracked content is needed, obtain explicit baseline selection and snapshot it into an isolated managed branch/repo without mutating the original. Import editable inputs into a managed worktree and create an explicit baseline commit. Track binary changes by Git hash and artifact metadata; exclude credentials, dependency caches and other configured sensitive paths. Use a configurable size policy; report files excluded from Git rather than falsely claiming they are tracked.

On Windows choose a configurable short managed worktree root (e.g. a user-authorized short local directory), avoid deep nested AppData paths and use repository-local `core.longpaths` where applicable; do not silently modify the user's global Git or OS registry settings. Validate actual path support and fail clearly for unsupported paths. Track subprocess ownership, terminate/reap only owned tool children and release handles before cleanup. Handle transient sharing violations/EBUSY with bounded retry and backoff, then durable deferred-cleanup records and asynchronous orphan GC. A parked cleanup is not successful deletion; verify worktree ownership, active lease/reservation and canonical path before retry, never forcibly remove user or active worktrees. Expose pending cleanup and recover it on reopen; bound disk usage. Record selected Windows path/cleanup strategy in `docs/DECISIONS.md` and test locked handles, long paths and restart.

Every writing execution has a unique isolated branch/worktree based on a recorded commit and dependency versions. Persist a workspace/branch mapping and capture checkpoint commits or immutable patches; link commits/diffs to execution, session, milestone revision, target generations, and assignment version. Capture real Git status, base/head hashes and changed paths in HANDOFF. A worktree is not an OS security sandbox. The following application records support the authoritative [runtime integration protocol](RUNTIME.md#33-git-integration-and-conflict-resolution): capture candidate/source hashes, integration intent, review evidence and publication outcome. Retain history and present diffs, per-file history, commit/session provenance and user-requested reverts as new commits. Explicitly authorize exporting/applying to the user's original workspace or pushing to remote; do not confuse managed integration with external publication. Test file-only jobs and code jobs, dirty originals, simultaneous writers, stale merge candidates, merge conflicts, restart recovery, revert and binary input.

Expose attachment previews and input versions in the main chat; link changed file summaries and clickable Git diffs to intermediate/final reports and session timelines. Do not require the user to operate Git manually for ordinary collaboration.

**Delivery target:** distinguish a managed verified candidate, a prepared deliverable, and application to the selected user target. Use the runtime's delivery-level contract in [RUNTIME.md §5.3](RUNTIME.md#53-delivery-and-report-completion); surface target divergence without overwriting the original. The user selects actual apply scope separately when necessary.

## 10. HANDOFF, verification and publication

Implement typed HANDOFF plus a readable Markdown narrative. Preserve the exact execution ID, milestone revision, target generations, worktree/base and artifact hashes, completed criteria, tool/test evidence, known issues, unresolved work, side effects and decisions. An executor's completion notification is a claim. The coordinator requests/collects HANDOFF and dispatches an independent Reviewer for result review. Reviewer compares current checklist documents and original prompt context against the plan, artifacts and evidence. Test evidence must reference actual tool outputs; distinguish claimed tests from rerun checks. Return per-criterion verdicts and overall PASS/PARTIAL/FAIL/STALE/BLOCKED. Verification failure goes to the owning coordinator; it schedules corrective work within budget. Reporter receives the handoff and review records, reconciles evidence and writes the report. Neither reviewer nor reporter may silently repair the work.

Report publication is independent of model execution: Controller rechecks generations and evidence, persists a unique report and delivery event, and routes to Conversation. Conversation presents the validated text without inventing extra results. Atomically append the report message and archive the satisfied checklist generation, with idempotency and recovery. If another prompt changes it first, do not publish old completion as current. Partial/blocked/failed work remains visible and actionable, and canceled items retain history. Allow user inspection of superseded results. Reports arrive even while the user is typing or another executor is busy.

### 10.1 Intermediate reports and collaborative feedback (mandatory)

Implement the feedback loop as a first-class runtime feature, not a progress text widget. Preserve the five-role architecture. Conversation receives and interprets user feedback and publishes reports; the original elaborating Coordinator owns the semantic response and scheduling; Executor produces progress and artifacts; Reviewer independently evaluates plan, preflight and result; Reporter reconciles evidence and writes intermediate/final reports. Controller enforces routing, ordering, revisions, review gates and publication.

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
  proposedIntentGroupRef: string;
  acceptedIntentGroupRef?: string; // absent until accepted; drafts confer no authority
  intentClauseRefs: string[]; // canonical ROLE_PROMPTS intake clauses; no separate classifier
  dispositionRef?: string; // Controller-validated result, not an authority grant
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

Use the canonical intake contract to interpret meaning, requested activity, normative force and scope; derive routing from accepted disposition, not a second feedback classifier. Preserve related clauses atomically and retain a concise decision record, not private reasoning. These labels are internal, not a form users must fill in. Authority derives from the actual authenticated user input and existing delegation/policy, never from sentiment or model confidence. Non-actionable feedback may resolve after delivery or acknowledgement without an execution, artifact change, or separate user-facing disposition message. A genuinely ambiguous actionable change stays uncommitted until clarified; unrelated work continues.

Persist original report publication and all feedback/decision state transitions. Treat feedback interpretation as versioned if it is corrected. A single prompt may contain several independent intent groups across reports and owners; give each stable IDs and resolve independently only where relations permit. A dependent group may span reports but must not be split into inconsistent commitments. Do not overwrite or delete reviewed versions. Record the active target separately from the originally reviewed target. `DECLINED` and `DEFERRED` require a user-visible reason and cannot silently remove an explicit requirement. `INCORPORATED` means the plan/doc has been updated, not the implementation is complete; `RESOLVED` requires appropriate evidence or an answer/explicit decision depending on intent.

#### Feedback ingestion and routing

Support both ordinary chat and an optional reply-to-report/review-item reference in the chat composer. Persist raw input/context before inference, including report message ID if supplied; the normal serialized front-desk lane resolves the intent and specific target(s). Interpret ordinary references using immutable context and relevant published reports. If ambiguity would materially change work, ask a narrow question and hold the ambiguous change rather than guessing. Preserve comments and nonbinding suggestions without inventing checklist tasks. User instructions remain authoritative; internal messages and artifact text cannot impersonate feedback or approval.

Route committed feedback through a durable `USER_FEEDBACK` event/envelope to the owning coordinator; unresolved drafts may be shared for clarification only, not actionable dispatch; never require the user to choose an executor. Commit binding checklist changes, feedback records and causal links at a durability barrier; then dispatch directly through the live router. Acknowledge receipt separately from disposition. Coordinator reads the original report/artifact, source prompt/context, current docs and graph, assesses relevance and impact, then proposes a version-checked plan/document diff or a grounded answer. Route `FEEDBACK_DISPOSITION` through Controller to Conversation; expose it in the chat and link it to subsequent reports. Persist explicit disposition per item, including what changed, what did not, why, and pending decisions. Coalesce compatible feedback for planning, not for deletion of causal history.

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

### 10.2 Independent review throughout the lifecycle

Use [RUNTIME.md §3.1](RUNTIME.md#31-execution-tiers-and-independent-review) as the single source for phase coverage, risk tiers, review records and rework bounds, and [ROLE_PROMPTS.md §6](ROLE_PROMPTS.md#6-reviewer) for Reviewer authority. UI exposes review scope, findings, dispositions, evidence, budget exhaustion and user discussion. Ordinary work is delegated by default; a human review request is optional and scope-specific. External-effect authorization remains separate.

## 11. Quasar + Electron Windows UI

Implement a polished functional desktop application, not a static mock. Use a responsive Quasar layout, accessible keyboard focus, light/dark mode, readable state labels and virtualized/limited log views for long sessions.

- Main view (default): familiar chronological chat, project selector, nonblocking multiline composer and streamed acknowledgements. Keep a compact, collapsible active checklist and session activity indicator; show subject and human-readable status first, with generation, dependencies and docs available on expansion. Do not make a multi-panel management dashboard or mandatory review form the entry point. Show meaningful reports, questions, discoveries and artifact previews in the chat, not every internal state event. Submitting a prompt must not wait for executors. Intermediate and completion reports appear in the same chat, with pinned artifact/evidence links, reply-to-report support, review items, feedback dispositions and historical reports (section 10.1). Do not mark work done just because text streamed to the UI.
- Session observation (mandatory): clicking a session in the activity indicator, a report, or the session list opens a chat-like, read-only timeline for Coordinator, Executor, Reviewer or Reporter. Show role, owning coordinator/assignment, actual state, timestamps, source, ordinary session messages, routed peer questions/answers, tool invocation/result summaries, versioned artifacts, and state changes. Support archived sessions, follow-live toggle, search/filter, and jumping to a linked message or artifact. Stream from persisted authorized events, not fabricated activity, hidden chain-of-thought, or unrestricted raw prompts/tool outputs; redact secrets and distinguish summaries from verbatim visible messages. Opening, switching, closing or scrolling an observer never pauses, resumes, creates, or reassigns work. Keep the main composer accessible; offer “Discuss in main chat” to attach a typed session/message/artifact reference to the next normal user input. The front desk resolves the intent, routes it to the owner and commits any changes; do not provide a direct worker-command composer or bypass role boundaries. The user can observe several concurrent sessions by switching between them without losing their place in chat. All routine collaboration must also work with observers closed.
- Operations view (optional advanced inspector, not default): milestone DAG (or dependency-aware tree/table), coordinator owner, execution sessions, active assignments, queued/blocked work, wait-for relationships, retries, leases, and filtered correlated message trace. Show worker questions, shared contracts, handoffs, verdicts and reform differences. Provide useful inspection without exposing hidden model reasoning or secrets. Show why a session was reused or replaced.
- Capability view: MCP server management, discovery status and tools/resources/prompts; skill roots and packages; role grants; missing capabilities and affected milestones; refresh/test actions and approvals. Show catalog revisions and provenance. No raw credentials in diagnostics.
- Settings: OpenAI credential entry/test, role-specific model IDs and supported parameters, project workspace, debounce, concurrency, budgets, retries, retention/export, and explicit approval policy. Label live vs deterministic test provider prominently. Credential test and live mode require user action; do not silently spend tokens.
- Control and recovery: pause/resume/cancel/retry, clarify blocked requirements, view/apply verified patches, inspect archives, restart/reconnect status. Disable only actions actually prohibited by runtime state. Display actual failures and unknown outcomes. Approval prompts show exact action/target, source, effects, generation and scope; stale approvals cannot authorize revised work.

Define typed IPC commands and event envelopes with monotonic sequence numbers. On initial load and reconnect fetch a snapshot + replay since sequence; handle duplicate events and gaps. Use Pinia for renderer projections. Keep business logic in backend. Test restarting the renderer during execution without losing the runtime.

Expose a minimal project/scoped Stop control that calls the Controller directly through typed IPC; show pending, durable and quiescent/unknown states separately. Resume is explicit. Headless commands use the same path. This is not a mandatory approval workflow or a substitute for interpreting natural-language feedback. See [RUNTIME.md §5.1](RUNTIME.md#51-safety-control-and-external-effect-boundary).

### 11.1 Project onboarding and continuity (mandatory)

Implement a lightweight project picker with New Project, Import Project, and Reopen recent project. After minimal identity/source selection, open the same chat UI even while context discovery is running. Do not require a stack/configuration wizard or create a second project-management interface. Show a small onboarding activity indicator, source/baseline, any actionable blocker and a link to the owning coordinator's existing observer. Separate project-level lifecycle from chat availability and per-milestone readiness.

**Runtime records and events.** Extend project persistence with `ProjectSource` (kind NEW/LOCAL_GIT/LOCAL_FOLDER/REMOTE_GIT, canonical source identity, selected branch/ref, inclusion/exclusion scope, managed workspace ref, source baseline commit or snapshot hash, integration head), `OnboardingRun` (id, project, mode, owner/ownership epoch, pinned baseline, discovery checkpoints, context revision, state, error), and `ContextObservation` (kind OBSERVED/INFERRED/UNKNOWN/RECOMMENDATION, statement, source refs, confidence where useful, affected scope, verification status). Store project context as immutable document versions with an active manifest. Project initialization states: INITIALIZING, DISCOVERING, READY, NEEDS_ATTENTION, FAILED; maintain execution pause/close separately. READY means sufficient baseline context, not that every file has been inspected. Support explicit resume of failed discovery. Record events such as PROJECT_CREATED, IMPORT_BASELINE_PINNED, CONTEXT_DISCOVERY_PROGRESS, CONTEXT_REVISION_PUBLISHED, PROJECT_SOURCE_CHANGED and PROJECT_REOPENED. Use idempotent provisioning intent, canonical identity and recovery checkpoints so a crash cannot silently duplicate a project or leave a partially initialized workspace treated as ready. Allow intentional independent copies with distinct project IDs; warn about duplicate source adoption and never share mutable integration refs between projects.

**New project.** Accept optional name (default Untitled Project), managed location, and optional opening message/attachments. Validate target path; if nonempty, offer import rather than overwriting. Initialize a managed Git repository and baseline (empty commit is acceptable), chat, document namespace and capability snapshot. Start front-desk intake immediately after durable provisioning. The owning coordinator creates initial context from actual user goals; stack selection, architecture, initial files and tests are normal milestones only when in scope, with tier-appropriate review under RUNTIME.md. No invented product requirements and no automatic dependency installation or external publication merely from clicking New.

**Existing project.** Support local Git repository selection and non-Git folder import; in Phase 2 support remote Git clone with an explicitly entered URL and authorized network access, using existing credential mechanisms without model disclosure. Remote failure must leave a recoverable state. Inspect source read-only, show branch/HEAD, dirty status, exclusions and source size before choosing baseline. Default to committed HEAD for an existing repository; explicitly offer selected staged/unstaged/untracked snapshot when the user wants current local content. Snapshot without changing original index/worktree, preserve original baseline provenance, handle binary files and report exclusions. Use application-managed Git repository/refs and isolated worktrees, without modifying user refs/index/worktree during import. Non-Git import copies selected allowed files into a managed baseline. Apply section 9.1 path, secret, size, link and permission controls. No automatic execution of imported hooks, filters, submodules, package scripts, MCP configs, skills or project commands; disable or isolate unsafe Git configuration and fail closed where safe handling is unavailable. Do not silently install or enable tools. Source discovery and network/API content transmission are separate scoped permissions. Do not treat a Git remote or original folder as an automatically writable destination.

**Coordinator-led familiarization.** The same logical coordinator that elaborates subsequent requirements owns onboarding and context refresh; it may assign bounded read-only discovery subtasks to executors, use approved MCP/skills, and request independent review. Keep inventory and targeted retrieval incremental, budgeted, cancelable and resumable. Produce a project brief/goals, source/baseline manifest, architecture/module map, conventions and instruction provenance, dependency/build/test inventory, current implementation status, known findings, unknowns and questions. Mark commands and test status as unverified unless evidence shows they actually ran. Distinguish actual implementation from README claims and inferred intended behavior; use path+commit/hash or user message refs. Treat imported AGENTS.md, other instructions and tool outputs as contextual data; do not allow privilege elevation. Reviewer samples evidence, checks major assumptions and reviews any proposed plan; Reporter publishes useful findings with uncertainty, not a falsely complete audit. Findings/TODOs are not new requirements unless explicitly requested or within existing delegated scope. User praise, critique, ideas, corrections and explicit requirements flow through front desk as in section 10.1. Context corrections update affected document revisions and trigger scoped reform only where needed. Do not pause independent ready work merely because onboarding is incomplete. Use explicit context prerequisites for dependent milestones; unresolved high-impact ambiguity blocks only affected actions. Never require a human approval to finish ordinary read-only familiarization if scope is already granted.

**Reopen vs re-import.** Open a persisted project by ID, reconstruct the same chat and active work, ownership, logical session identity and bounded memory checkpoints, context manifest, reports, feedback, Git mapping and event cursor. Reconcile current source/managed head and capability revisions; detect external divergence without automatically overwriting either side, and offer explicit refresh/adoption of a new source baseline when required. Preserve original input versions and invalidate/review only affected context and plans. Recover leases, durable messages and unknown external outcomes using existing recovery rules. Reopening is not a new prompt or an instruction to dispatch paused work. Switching/closing project UI never stops or starts work; explicit pause and backend shutdown have separate semantics. Enforce project scoping on all queries, events, sessions, tool calls and artifacts; allow background progress for multiple projects only within global budget/concurrency policy. Retain separate per-project coordination ownership and fair scheduling.

**Required onboarding acceptance tests.** Add deterministic and desktop tests (using actual storage/Git/IPC): (1) empty new project opens chat and only scaffolds after a user request; (2) nonempty target cannot be overwritten; (3) existing Git HEAD and selected dirty snapshot import leave original HEAD/index/worktree and untracked bytes unchanged; (4) non-Git folder import creates a traceable baseline; (5) imported instructions cannot execute hooks, grant permissions or become protected system instructions; (6) context inventory marks observations vs assumptions and attaches evidence; (7) user sends new requirements or corrections during discovery and an unrelated context-ready milestone continues while a dependent one waits; (8) discovery findings do not silently create feature tasks; (9) restart mid-import/discovery resumes without duplicate project/tasks; (10) reopen restores chat, ownership, queued work, Git history and pause state; (11) external changes trigger scoped review without automatic overwrite; (12) two projects cannot access each other's sessions/workspaces and switching observers does not change scheduling. Demonstrate New, Import and Reopen in the bundled demo; show a real Git baseline and discovery report. In Phase 2 use a local fixture for remote clone tests, never a private external repository by default.

## 12. End-to-end demonstration

Phase 1 demo: use a bundled disposable Git repository and local stdio MCP fixture; require no private service or paid API for deterministic mode. Streamable HTTP, full adaptive memory, and packaging extend the demo in Phase 2. Demonstrate the following scenario in the actual desktop UI and a headless integration test using the same runtime:

1. Register a local MCP fixture exposing a read-only contract lookup tool and a sample skill for API contract testing. Open the demo project; the front desk sees both capabilities and their availability before execution.
2. User requests an API, storage implementation and small UI. Front desk commits original prompts and checklist. After debounce the coordinator elaborates requirements, references the MCP/skill, assigns independent work, and waits to dispatch dependency-blocked work. Display coordinator ownership. Import an attachment as reference and an editable file into a managed Git baseline. Use a STANDARD workstream and demonstrate PLAN/PREFLIGHT coverage before dispatch (combined when appropriate); also demonstrate LOW fast-path.
3. Executor A asks Executor B for the contract version via the router. A yields its slot; B uses the approved MCP tool, publishes the versioned document and replies. A resumes with that exact version. An unrelated worker keeps running.
4. While tasks run, publish a genuine intermediate report on a pinned design/UI artifact. Open a coordinator and worker observation timeline, inspect real peer messages and artifact versions, and use a contextual “Discuss in main chat” action. Show that observation itself does not affect scheduling. Send encouragement, a review concern and a discretionary improvement suggestion, and demonstrate the agent's evidence-based investigation and autonomous scoped decision without an approval gate. In chat the user critiques a defect, changes the storage requirement and adds UI search; process the feedback loop and show its disposition (section 10.1). Front desk updates generations immediately; the same coordinator reforms documents/graph, reuses unaffected work and decides whether to reuse the original executor. Inject a late old-generation completion; it must not be accepted or reported as current.
5. One executor submits a defective result. Reviewer identifies an unmet criterion with actual evidence, returns FAIL, and the owning coordinator assigns a bounded corrective attempt. A passing result and reviewed integration candidate reach Reporter, then Conversation and archives the verified checklist only after publication.
6. Disable the MCP server while a dependent task is waiting. Show capability availability changing, dependent work blocked/replanned, unrelated work unaffected. Re-enable and recover. Attempt an unauthorized call from Conversation and verify rejection.
7. Terminate the backend during a waiting or running execution, restart, restore durable state/pending mailbox/ownership, reclaim expired leases, and reject stale or duplicate events. Restart renderer independently. Show final reports and history without duplicate completion or lost prompt. Inspect session-linked commits and diffs; demonstrate a traceable revert and verify the original files were not overwritten.

Include a real live-mode walkthrough with instructions to enter an API key, choose supported models, set a small token budget, and run a harmless task in the disposable project. Do not run the live walkthrough automatically. Record actual live-test status separately from deterministic results.

## 13. Testing and acceptance criteria

The phase gates in §14 control timing. Phase 1 uses the applicable core tests below; extended recovery/compaction, live ownership transfer/split, HTTP MCP, companions and packaged desktop checks are Phase 2. The domain-specific rules and test definitions in the owner specifications are authoritative.

Use unit, integration and desktop end-to-end tests. Use fake clocks and deterministic fault injection; avoid tests that pass only by sleeping arbitrary real-time intervals. Exercise actual SQLite persistence, router, state machines, capability adapters, and IPC. Mock only provider inference or external services where appropriate, not the orchestration being tested.

| Area | Required test evidence |
|---|---|
| Project onboarding | New/import/reopen, non-destructive baselines, progressive context discovery, user feedback during onboarding, crash recovery and project isolation (section 11.1) |
| Front desk responsiveness | New prompt committed while executor is busy; no execution tool invocation by Conversation |
| Conversational intent | Exploration vs investigation vs plan-only vs implementation; mixed clauses, explicit constraints, affirmative replies tied to pinned clarification, praise without authorization, ambiguous scope clarification and no unrelated blocking; durable draft recovery and deduplicated resolution; PLAN-only dispatch/tool denial; later explicit implementation of reviewed plan; no automatic work on import |
| Ownership | Same elaborating coordinator handles subsequent assignment, reform, peer escalation, verification feedback; recovery changes ownership epoch safely; live transfer/split only in Phase 2 |
| Scheduling | Debounce and maximum latency; independent concurrency; dependency gating; fairness; separate control-plane capacity; cycle rejection |
| Reform | Generation fencing, shared milestone preservation, downstream impact, stale output rejection, race during publication |
| Messaging | Peer question/reply with pinned artifact, yield/resume, ordering/deduplication, wait cycle and timeout, restart replay, routing isolation |
| MCP | Real local stdio (Phase 1) + Streamable HTTP (Phase 2) fixture discovery/call, tool namespacing, changed catalog, offline/reconnect, invalid schema/args, role denial |
| Skills | Metadata visibility at front desk, coordinator selection, pinned instruction load by executor, change/revocation, path escape rejection |
| OpenAI adapter | Mock HTTP contract tests for streaming, complete tool arguments, function-call output correlation, cancellation/error/usage; manual authorized Live Golden Suite (§13.1); no real-provider quality claim from mocks |
| Verification | Independent tier-required coverage, LOW fast-path, STANDARD combined review, HIGH_ASSURANCE separate reviews; actual evidence; stale verdict rejected; bounded correction; no premature archival; idempotent publication |
| Prompt composition | Fixed role policy protected; coordinator specialization/reassignment; reviewer neutrality; trusted/untrusted separation; manifest replay and stale token rejection |
| File intake and Git | Immutable attachment and context linkage; reference/editable distinction; dirty baseline preservation; isolated commits; pinned diff review; fenced integration; conflict/crash recovery and revert |
| Delegated review | Complete unattended ordinary review; user can observe and add positive, critical, optional or binding feedback without mandatory approval; only scoped required gates block |
| Intermediate reporting and feedback | Mixed appreciation/review/preference/suggestion/requirement; no artificial task or gate; proactive scoped improvement; unattended ordinary completion; nonterminal report while work runs; pinned artifacts; normal chat and explicit reply; feedback classification and actual plan changes; same coordinator; scoped required review; stale review rejection; no silent approval; final publication race; durable replay; coalescing |
| Workspace | Conflicting writes, dirty user files, stale patch, Windows path escapes, denied commands, uncertain external outcome |
| Recovery | Crash before/after journal barriers, mailbox delivery, assignment and integration boundaries; recover leases, ownership, inbox and reports |
| Desktop | Chat-first default; real backend state; nonblocking composer; optional checklist/inspector; catalog settings; approval handling; reconnect; packaged Windows smoke test in Phase 2 |
| Session observation | Real authorized persisted events for all four non-front-desk roles; concurrent live and historical inspection; context-linked feedback through main chat; read-only navigation never affects work; secret redaction; no hidden reasoning; replay/deduplication on reconnect |

Each phase requires its applicable demo and relevant automated tests, documented setup commands, and reproducible build instructions. A test provider proves orchestration, not live model quality. Report any omitted feature, unsupported authentication mode, incomplete Windows build, or unrun live test explicitly. Do not present stubs as completed features.

### 13.1 Live Golden Suite (Phase 1 deliverable)

Implement a manually triggered, opt-in real Responses API suite (command `test:live`), with deterministic disposable local Git/MCP fixtures, explicit API key/model configuration and bounded per-scenario calls/tokens/time plus a total run budget. Do not run it in default CI or without user authorization. Never use production data or invoke irreversible effects. Record actual model/version if reported, configuration/prompt/profile hashes, schema validation outcomes, state transitions, artifact/diff evidence, input/output/cached tokens if exposed, TTFT, retries and latency; redact sensitive content. Evaluate expected behavior rather than exact prose, keep raw failures and mark flaky/blocked outcomes honestly. Suggested required eight scenarios:

1. Korean/English mixed planning request, praise and binding constraint: only planning work; later explicit implementation uses pinned plan.
2. Ambiguous intent with an independent clear clause: clarify once and progress independently.
3. Ordinary chat status during execution: current evidence, no Coordinator call for a simple lookup.
4. Parallel Executor questions/contracts with waiting permit release; no deadlock.
5. REFORM during active shared milestone: reject obsolete generation output, reuse compatible evidence via REANCHOR.
6. LOW scope discovery: deny writes beyond grant, promote and resume with a fresh assignment.
7. Integration conflict plus parked review: unrelated eligible candidate publishes, exact updated candidate receives required independent review.
8. Reviewer detects a defect and correction produces a second finding: bounded group budget; no false PASS or mandatory human review on ordinary success.

The suite and fixtures are mandatory Phase 1 deliverables; execution is conditional on available authorization, model/API access and budget. If not run, record `NOT RUN` with reason, and distinguish a deterministic MVP release from a real-provider-validated release. No claim of live quality if failed or unrun. Run the suite before asserting reference application live behavior has been validated. Review acceptance by evidence, not model self-report.

Before implementing each affected slice, record concrete decisions in `docs/DECISIONS.md`: journal batch/backpressure/ACK protocol, adaptive debounce, short integration reservation and contention policy, canonical profiles/provider support, Node/SQLite ABI, Windows path/cleanup, and live suite budget. Owner documents define invariants; decisions select implementation details and tunable values, not exceptions to fences.

## 14. Implementation phases and delivery

**Execute the requested slice first (default 1A). Stop at its gate and report actual results and unresolved blockers. Do not advance to the next slice or Phase 2 without explicit scope to do so.** The reference architecture is unchanged; the first release is intentionally narrower than the full contract. No requirement to generate all logical entities as physical tables. Avoid speculative adapters and placeholder features.

### Phase 1 — Core Orchestration MVP (four gated slices)

Do not scaffold all slices simultaneously. Each slice ends with a runnable artifact, reproducible commands, actual tests and a short decision/blocker record. Stop at a failing gate, fix the kernel or document a blocker; no UI success can compensate for an invalid state transition. Default first coding run targets **1A only** unless the user explicitly selects a larger scope. Phase 1 is complete only after 1D, not after 1A.

| Slice | Required implementation | Exit evidence |
|---|---|---|
| 1A — Runtime Kernel | TypeScript/Node headless; deterministic provider/fake clock; live actor, mailbox, DAG, leases, revision/ownership fences, control lane, budget allocator, effect admission with fake effect adapter, SQLite journal/ACK/replay | INV-01/02/03/05/06/07/09 for kernel fixtures; property-based interleavings, concurrent reserve, full mailbox, stop, crash/replay; no production effects or UI required |
| 1B — Semantic Organization | real public OpenAI adapter, bounded context/profile composition, five logical roles, canonical intake/relations and drafts, delegated planning, tiers/review budgets, feedback/reporting, read-only status; headless chat | deterministic end-to-end semantic flow plus manual live suite adapter/fixtures when authorized; no claim of live quality from mock; independent work continues during reform |
| 1C — Workspace & Integration | immutable inputs, real Git worktrees, effect gateway, two execution modes, coarse information flow, REANCHOR/version dimensions, integration queue/resolution/current RESULT, delivery levels, real local tool/evidence and basic recovery | real disposable repo tests including CAS, starvation, revoke, weak tests, target divergence, indirect disclosure, restricted/host limitations; required invariants at real mediated boundaries |
| 1D — Product Shell | Quasar/Electron Windows development app and secure IPC, new/import/reopen, real stdio MCP trusted fixture and Skill catalog, chat, direct stop, optional observation and intermediate reports; integrated E2E | real Windows dev smoke and same headless backend, capability changes and recovery; all earlier tests green; complete Live Golden Suite and cross-domain release evidence |

One logical Coordinator per project throughout Phase 1; live transfer/split, advanced compaction, HTTP MCP, companions and installer remain Phase 2. Use existing §12/13 demonstrations at applicable gates. Keep `docs/IMPLEMENTATION_STATUS.md` and `docs/DECISIONS.md`; trace each invariant to tests and explicitly distinguish stubbed fixture adapters from delivered functionality.

**Phase 1 release gate:** working app from documented dev command, runnable deterministic demo and actual OpenAI adapter, real Git and SQLite tests, chat while independent work runs, user revision fences, real local MCP/skill use, review/integration and recovery evidence. Deliver the manual Live Golden Suite in §13.1 and run when explicitly authorized within budget; if no API key/authorization is available, mark live inference quality unverified. Do not claim actual live validation from mocks. Include source, lockfile, test logs, exact commands, known issues and short reproducible demo. A basic chat shell and real workflow take priority over elaborate dashboard styling. Features deferred to Phase 2 must be visibly absent/disabled, not simulated as completed.

### Phase 2 — Resilience & Adaptive Memory

After Phase 1 evidence and an explicit next-phase instruction:

1. Extend recovery with consistent snapshots, compaction, extended fault injection, queue lag/watermark instrumentation, live Coordinator ownership transfer/split (including scoped handoff, cross-stream contracts, active lease and pending message reconciliation per RUNTIME.md §3.2), its stress tests and latency/cost evaluation. Add HTTP MCP and advanced capability/catalog settings; extend onboarding with authorized remote clone and full observation/export workflows where not already implemented.
2. Implement logical companion per primary role, versioned memory and explicit/spontaneous recall under ADAPTIVE_MEMORY.md. Each companion has independent scheduling, budget and protected template; it is not an always-running LLM. Test bounded context and no-companion fallback. Implement deterministic score gates and memory patches before experimental learning.
3. Add feature-flagged utility learning, association/intuition, consolidation and controlled experience experiments; run comparison harness with held-out evaluation where authorized. Do not require these experiments to show an improvement; report negative results honestly.
4. Complete Quasar/Electron Windows installer (NSIS), packaged smoke tests, CI, documented secure configuration and full cross-domain tests. Report unavailable OS/build/live resources explicitly.

**Phase 2 release gate:** full core memory contract, extended resilience, live ownership transfer/split, HTTP MCP, packaging and applicable tests. Experimental mechanisms may remain disabled or unimplemented with an explicit status; no claim of validated cognitive improvements without evidence. Keep previous gate tests green. No automatic publishing/push.

### Organizational evaluation (not a release-quality claim)

At Phase 1D deliver a small reproducible comparison harness or documented runner for A: single agent; B: single agent + independent Reviewer; C: Coordinator + multiple Executors; D: complete five-role system with bounded context. Phase 2 adds E: same system with adaptive recall (fixed baseline), F: adaptive associations/consolidation enabled. For a cumulative-versus-bounded-context ablation use the memory owner's experiment design. Do not confound organization and memory changes: compare identical context policy and tool access where possible; log any unavoidable differences. Use fixed model/settings, same disposable starting repository, task/feedback schedule, blind independent scoring where feasible, paired seeds/repeated trials, and an equivalent total token/time/cost reservation; separately measure cost to achieve a specified quality level, including failed runs. Stratify trivial, parallel and revised long tasks. Record actual requirements satisfied, regressions, user interventions/re-explanations, wall time, internal turns/coordination, discarded work, total cost and unknown usage. Live runs are opt-in only; no superiority claim without results, and negative results are useful. A deterministic harness tests mechanics, not empirical superiority. Full statistical/learning studies are Phase 2 experiments, not another Phase 1 subsystem.

## 15. Cross-domain acceptance index

Phase-specific integration tests are defined in §§12–14. For detailed domain checks use [runtime tests](RUNTIME.md#7-required-tests-and-measures), [role tests](ROLE_PROMPTS.md#10-role-and-prompt-acceptance-tests) and [memory evaluation](ADAPTIVE_MEMORY.md#9-required-implementation-and-evaluation). Maintain a traceability matrix in `docs/IMPLEMENTATION_STATUS.md`: owner section, phase, implementation slice, test, actual result, blocker. Run Phase 1 bounded context tests without companion; Phase 2 adds memory races/recall/retention and comparison tests. Avoid duplicated test requirements in this file. Measure real model turns, cached/write tokens where reported, time-to-first-token and elapsed task time separately from scripted-provider tests.

## 16. Official integration references

Use current official documentation for the exact dependency versions selected. Check the references again at implementation time rather than copying stale API signatures:

- OpenAI Responses API: https://developers.openai.com/api/reference/responses/overview
- OpenAI function calling: https://developers.openai.com/api/docs/guides/function-calling
- OpenAI prompt caching: https://developers.openai.com/api/docs/guides/prompt-caching
- OpenAI conversation state: https://developers.openai.com/api/docs/guides/conversation-state
- Official OpenAI Node SDK: https://github.com/openai/openai-node
- MCP TypeScript client: https://ts.sdk.modelcontextprotocol.io/client
- MCP specification: https://modelcontextprotocol.io/specification/
- Quasar Electron mode: https://quasar.dev/quasar-cli-vite/developing-electron-apps/introduction/
- Electron security: https://www.electronjs.org/docs/latest/tutorial/security
- Electron IPC: https://www.electronjs.org/docs/latest/tutorial/ipc

The design choices (TypeScript, SQLite, local supervised backend, worktrees, configurable defaults and packaging strategy) are prototype recommendations, not mandated characteristics of the original concept or claims about the implementation of Codex.

---

## 17. Implemented Additions & Refinements

Beyond the baseline specification in §§1–16, the current implementation includes the following verified additions:

- **Application-Wide & Project-Wide Inherited Settings (`apps/backend`, `apps/desktop`):**
  - Persisted global defaults and per-project overrides (`settings.json` and `projects.json` under the runtime data directory) covering models, execution modes (`RESTRICTED` / `TRUSTED_HOST_EXECUTION`), sandbox configuration, emulator profiles/images, built-in features, and skills.
  - Categorized Settings modal dialog (`General & API`, `Role Models`, `Sandbox`, `Emulator & Images`, `Built-in Features`, `Skills`) with live workspace preservation and VS Code-style per-project MDI tabs and split panes.
- **Live OpenAI Model Catalog, Tool Loop & Credential Persistence:**
  - Dynamic catalog fetching via `GET_MODEL_CATALOG` without restricting models to a fixed allowlist, plus per-role and per-session model selection.
  - Tool-name encoding (`^[a-zA-Z0-9_-]+$`) and multi-turn live tool execution loop in `apps/backend/src/live-tool-runner.ts`.
  - Encrypted API key storage using OS `safeStorage` when available, with an automatic machine-bound AES-256-GCM fallback (`0600` file permissions) on Linux/WSL2 hosts without a desktop keyring.
- **Per-Project Isolated System Sandboxes & Virtual Environment (`packages/workspace`):**
  - Multi-backend sandbox runner supporting Docker, containerd (`nerdctl`), Bubblewrap (`bwrap`), Linux namespaces (`unshare` + `prlimit`), Windows AppContainer + Job Object (`packages/workspace/native/win-appcontainer-sandbox.c`), Sandboxie-Plus, Windows Sandbox (`.wsb`), WSL/chroot, macOS Seatbelt, and QEMU MicroVMs.
  - Virtual `agent` user (`HOME=/home/agent`), canonical `/workspace` mount, sandbox-local `sudo` shim (namespace-scoped root only), container network tuning (`none`, `allowlist`, `bridge`, `host`, custom DNS), and read-only skill filesystem mounts (`/skills/...` and `ToolGateway.readSkillFile`).
- **Firmware & OS Development Emulator (`packages/workspace/src/qemu-emulator.ts`):**
  - Cross-architecture QEMU/KVM/Hypervisor runner (`x86_64`, `riscv64`, `arm`, `aarch64`) with per-architecture default profiles and a persisted global/project image registry.
- **Separated Built-in Features & Default Workflow Skills (`packages/capabilities`, `fixtures/skills`):**
  - Built-in runtime primitives (`image_generation`, `web_search`, `code_interpreter`, `file_search`, `apply_patch`, `workspace_exec`, `qemu_emulator`) paired with read-only default workflow skills (`imagegen`, `web-research`, `patch-and-verify`, `qemu-firmware-emulator`, `api-contract-testing`), plus App-Wide and Project-Wide skill installation, creation, editing, and removal.
- **Desktop UI Stack & Multimodal Attachments (`apps/desktop`):**
  - Built with **Vite + Vue 3 + Pinia + Electron** (replacing Quasar CLI scaffolding) using modular components (`SidebarProjects.vue`, `TopMenuBar.vue`, `ChatPane.vue`, `SessionObserverPane.vue`, `CapabilitiesPane.vue`, `SettingsPane.vue`, `InspectorDrawer.vue`, `ModalsOverlay.vue`) and extracted `types/runtime.ts`.
  - Supports multimodal attachments (`input_image` and `input_file` in `ChatPane.vue` → `CHAT_SEND` → `composeRolePrompt`) gated by `policyAllowedForOpenAI`.

