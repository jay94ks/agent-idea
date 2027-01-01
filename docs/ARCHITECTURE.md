# Architecture Overview

[한국어 (Korean)](ko/ARCHITECTURE.md) · [README](../README.md) · [Security](SECURITY.md)

Agent Idea is built as a TypeScript modular monolith across `packages/*` and `apps/*`.

## From a request to a decision

Conversation receives the request. Coordinator plans the work, Executor makes changes, Reviewer checks evidence and Reporter summarizes the outcome. A [desk decision](../packages/runtime/src/desk-requests.ts) can hold the linked milestones or checklist items until the user responds. [Quick Explorer](EXPLORER.md) returns a proposal that the user can bring to Conversation. The optional [guidance reviewer](../apps/backend/src/guidance-review.ts) uses application settings and the project budget in a separate session without project instructions, tools or memory.

The backend watches shared and role-specific guidance and applies changes at a safe compaction boundary. The Executor retains the last 12 successful changes for its current assignment separately from the summary, recording up to eight paths of 192 characters per change and counting omissions. Review still requires evidence from the candidate being assessed. See [the Fusion incident](DECISIONS.md#d-433--preserve-write-receipts-through-executor-compaction).

## Core Packages

- **`packages/contracts`:** Shared Zod schemas, `LiveEvent`, `SessionEnvelope`, `Clock`/`FakeClock`, proposal DTOs (`IntakeProposal`, `PlanProposal`, `ReviewVerdict`, `AssignmentBrief`), `MilestoneRecord` (including `assignedModel`, `modelSelectionRationale`, `sandboxProfile`), and `StatusProjection`.
- **`packages/persistence`:** Local SQLite journal and snapshots (`SqliteStore` with WAL mode, `PersistenceWorker` with bounded queues and contiguous ACK tracking).
- **`packages/runtime`:** In-memory deterministic runtime (`ProjectRuntime`, `RecoveryManager`, `MessageRouter`, `DagScheduler`, `HierarchicalBudgetAllocator`, `EffectGateway`, intake/review/feedback engines, and `evaluateReanchor`).
- **`packages/model-openai`:** [Provider selection](../packages/model-openai/src/provider-factory.ts) routes each session by model to OpenAI Responses, Anthropic Messages or xAI Responses. The package also owns the model catalogs and `composeRolePrompt`. [Batch mode](BATCH_MODE.md) remains a research proposal.
- **`packages/workspace`:** Git worktree manager (`GitWorkspaceManager`), single-flight `IntegrationQueue`, `ToolGateway` (including `writeWorkspaceFile` with recursive directory creation, role-scoped `writeRuntimeDocument` under `.agent-idea/docs/`, and sandboxed `runCommandWithTelemetry`), OS sandbox runner (`sandbox.ts`, `windows-sandbox.ts`, native `win-appcontainer-sandbox.c`), and QEMU/KVM emulator runner (`qemu-emulator.ts`).
- **`packages/capabilities`:** `CapabilityRegistry`, stdio/HTTP MCP client (`McpClientManager`), filesystem-backed `SkillManager` and `MethodologyManager` with read-only package access, and built-in feature catalog (`builtin-features.ts`).
- **`packages/memory`:** Versioned per-role memory companions (`MemoryStore` with disk `exportSnapshot`/`importSnapshot` persistence under `<appDataRoot>/memory/<projectId>.json`), asymmetric role allowlists, two-stage recall (`RecallEngine`), and transitive forgetting.

## Applications

- **`apps/backend`:** Supervised Node.js child process communicating over private inherited IPC (`ipc-server.ts`, `onboarding.ts`, `live-tool-runner.ts`, `session-compactor.ts`). Runs the DAG parallel milestone wave scheduler with bounded per-milestone retry caps, mid-pipeline scoped REFORM, per-session context compaction & memory reflection, real `builtin.apply_patch` / sandboxed `builtin.workspace_exec` / `builtin.qemu_emulator` / `builtin.web_search` / `builtin.code_interpreter` / `builtin.image_generation`, and monotonic `RUNTIME_EVENT` push emission.
- **`apps/desktop`:** Electron main/preload (`contextIsolation: true`, `nodeIntegration: false`, `runtime:event` push relay) and modular Vue 3 + Pinia UI (`App.vue`, `SidebarProjects.vue`, `TopMenuBar.vue`, `ChatPane.vue`, `ActiveWatchPane.vue` / `능동 관찰`, `PipelinePane.vue`, `SessionObserverPane.vue`, `CapabilitiesPane.vue`, `SettingsPane.vue`, `InspectorDrawer.vue`, `ModalsOverlay.vue`).
