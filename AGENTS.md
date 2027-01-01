# AGENTS.md

Repository-specific guidance for coding agents working in `agent-idea` (Conversation-Driven, Revision-Aware Agent Orchestration, Design Revision 1.4).

> **Important:** This file governs development of this repository. Keep it strictly separate from the runtime's user-installed `SKILL.md` packages (e.g., `fixtures/skills/` or user-configured skill roots).

## 1. Repository Status & Scope

- **Current state:** Specification-only repository (no `package.json` or application code scaffolded yet).
- **Default implementation target:** **Phase 1, Slice 1A (Runtime Kernel)** only, unless the user explicitly expands the scope.
- **No premature scaffolding:** Do not scaffold all Phase 1 slices or Phase 2 subsystems at once. Advance slice-by-slice after each gate passes.

## 2. Normative Documents (Single Source of Truth)

Do not duplicate or invent competing rules. Defer to the owner document for each topic:

| File | Normative Scope |
|---|---|
| [README.md](README.md) / [README.ko.md](README.ko.md) | Non-normative motivation, overview, and illustrative examples |
| [RUNTIME.md](RUNTIME.md) | Kernel invariants (`INV-01`–`INV-12`), state machines, live router, scheduler, risk tiers, review budgets, ownership, Git integration, durability, recovery, safety/information-flow/delivery boundaries |
| [ROLE_PROMPTS.md](ROLE_PROMPTS.md) | Role authority, protected prompt templates, cache-friendly composition, canonical DTOs (`IntakeProposal`, `IntentClause`, `IntentRelation`, `AcceptedIntentGroup`, `PlanProposal`, `ReviewVerdict`, `AssignmentBrief`), onboarding role behavior |
| [ADAPTIVE_MEMORY.md](ADAPTIVE_MEMORY.md) | Context lifetime, memory classes, role-asymmetric allowlists, recall pipeline, transitive forgetting, Phase 2 companions and evaluation |
| [IMPLEMENTATION.md](IMPLEMENTATION.md) | Tech stack, repo layout, process/trust boundaries, domain model, intake/feedback/onboarding flows, UI, phased delivery (`1A`–`1D`, Phase 2), Live Golden Suite, cross-domain acceptance |
| [MILESTONES.md](MILESTONES.md) | Phased execution roadmap, slice gates, and exit criteria derived from `IMPLEMENTATION.md §14` |

English is canonical for repository documentation, default UI labels, public interfaces, and code identifiers. Accept user messages and produce user-facing reports in the user's language.

## 3. Coding Agent Execution Rules

1. **Inspect before editing; preserve proposals:** Read existing files first. Preserve the original design documents (`README*.md`, `RUNTIME.md`, `ROLE_PROMPTS.md`, `ADAPTIVE_MEMORY.md`, `IMPLEMENTATION.md`) unless resolving an explicit specification conflict.
2. **Record decisions before coding affected slices:** Document concrete implementation choices and tunable defaults in `docs/DECISIONS.md` before implementing each affected slice (journal batch/backpressure/ACK, adaptive debounce, integration reservation/contention, canonical tool profiles/provider support, Node/SQLite ABI, Windows path/cleanup, Live Golden Suite budget).
3. **Maintain traceability:** Keep `docs/IMPLEMENTATION_STATUS.md` updated with milestone status, decisions, tests, actual results, invariants mapped to tests, and open blockers.
4. **Never weaken invariants:** Do not relax architecture, fences, or assertions to make tests pass. When an implementation detail is unspecified, choose the simplest option that preserves `INV-01`–`INV-12`, document it in `docs/DECISIONS.md`, and proceed.
5. **No fabricated evidence:** Never fabricate API calls, test output, build success, or Windows packaging results. Clearly distinguish deterministic `ScriptedTestProvider` verification from authorized `OpenAIResponsesProvider` live runs (`test:live`).
6. **External & secret boundaries:** Never publish packages, push commits, create remote repositories, install untrusted MCP servers, or run billable live API tests without explicit user authorization. Never commit credentials, API keys, or secrets.

## 4. Architecture & Technology Guardrails

- **Stack:** TypeScript throughout, supported Node.js LTS, Vue 3 + Quasar CLI (Vite), Electron, Pinia, local SQLite, official OpenAI Node SDK (Responses API), official MCP TypeScript SDK, Zod (at untrusted boundaries), Vitest, Git worktrees. Prefer `pnpm` workspaces.
- **Modular monolith:** Do not split into separate deployable services or introduce Redis, Kubernetes, or an external message broker.
- **Process & trust boundaries:**
  - `apps/backend` runs as a supervised, independent Node.js LTS child process using an inherited private IPC channel (do not expose an unauthenticated localhost HTTP service).
  - Electron main is a narrow typed IPC bridge (`contextIsolation: true`, `nodeIntegration: false`). Renderer has no API keys, raw SQLite access, Node FS, shell, or direct MCP connections.
  - Keep SQLite (prefer `node:sqlite` or a standalone Node-ABI binding) inside `apps/backend`'s persistence worker—never load native SQLite in Electron main/renderer.
- **Live runtime vs. persistence:** Normal scheduling and inter-session communication run in memory via `ProjectRuntime`, `MessageRouter`, and `EventBus`. SQLite is for durability, recovery, and archives—never poll database tables to drive execution.
- **Prompt & capability safety:**
  - Keep prompt composition cache-friendly (`Constitution → Role Contract → Project Conventions → stable Pinned Docs`, volatile state in suffix).
  - Knowing a capability exists (`capabilities.list`/`search`/`describe`) never grants permission to invoke it. Route all tool/MCP/Git calls through `ToolGateway` with role, project, execution, generation, ownership, lease, and budget checks.
  - Default execution mode is `RESTRICTED` (no arbitrary shell, repo scripts, hooks, or untrusted stdio MCP). `TRUSTED_HOST_EXECUTION` is an explicit per-project opt-in with documented host-level limits.
- **Phase 2 exclusions during Phase 1:** Do not build live Coordinator ownership transfer/split, Streamable HTTP MCP, adaptive memory companions, advanced snapshot compaction, or the Windows NSIS installer during Phase 1. Keep Phase 2 features visibly absent/disabled rather than stubbed as complete.

## 5. Target Repository Layout & Commands

```text
/
  README.md / README.ko.md        # Design proposal (non-normative)
  RUNTIME.md                      # Live execution & recovery spec
  ROLE_PROMPTS.md                 # Role authority & prompt/DTO contracts
  ADAPTIVE_MEMORY.md              # Adaptive memory & evaluation spec
  IMPLEMENTATION.md               # Implementation contract & phase gates
  AGENTS.md                       # This file
  MILESTONES.md                   # Phased roadmap & slice gates
  apps/
    desktop/                      # Quasar + Electron (src/, src-electron/)
    backend/                      # Node runtime entry point, headless/dev CLI
  packages/
    contracts/                    # Zod schemas, events, IPC, canonical DTOs
    runtime/                      # Actor state, router, scheduler, sessions
    persistence/                  # Async SQLite journal, snapshots, archives
    memory/                       # Phase 2 memory companions & recall
    model-openai/                 # OpenAI Responses API & ScriptedTestProvider
    capabilities/                 # MCP client, skill manager, tool registry
    workspace/                    # Artifact store, Git worktrees, ToolGateway
  fixtures/
    mcp/                          # Local stdio (+ Phase 2 HTTP) test server
    skills/                       # Bundled SKILL.md fixtures
    sample-project/               # Disposable coding example
  tests/
    integration/
    e2e/
  docs/                           # GETTING_STARTED, ARCHITECTURE, SECURITY, DECISIONS, IMPLEMENTATION_STATUS, DEMO
```

Planned root scripts: `dev`, `build`, `typecheck`, `lint`, `test`, `test:integration`, `test:e2e`, `demo`, `test:live` (manual opt-in), and `build:win` (Phase 2).

## 6. Verification Discipline

- Use fake clocks, deterministic fault injection, real SQLite, and disposable Git fixtures—avoid arbitrary `sleep`-based tests.
- Kernel tests must exercise concurrency and interleavings (property-based command sequences / reference state machine) for `INV-01`–`INV-12`.
- Re-run relevant tests after every slice and report exact commands, observed counts/results, and any blockers or `NOT RUN` items honestly.
