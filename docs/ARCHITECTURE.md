# Architecture Overview

[한국어 (Korean)](docs/ko/ARCHITECTURE.md) · [README](../README.md) · [Security](SECURITY.md)

Agent Idea is built as a TypeScript modular monolith across `packages/*` and `apps/*`:

## Core Packages

- **`packages/contracts`:** Shared Zod schemas, `LiveEvent`, `SessionEnvelope`, `Clock`/`FakeClock`, proposal DTOs (`IntakeProposal`, `PlanProposal`, `ReviewVerdict`, `AssignmentBrief`), `MilestoneRecord` (including `assignedModel`, `modelSelectionRationale`, `sandboxProfile`), and `StatusProjection`.
- **`packages/persistence`:** Local SQLite journal and snapshots (`SqliteStore` with WAL mode, `PersistenceWorker` with bounded queues and contiguous ACK tracking).
- **`packages/runtime`:** In-memory deterministic runtime (`ProjectRuntime`, `RecoveryManager`, `MessageRouter`, `DagScheduler`, `HierarchicalBudgetAllocator`, `EffectGateway`, intake/review/feedback engines, and `evaluateReanchor`).
- **`packages/model-openai`:** OpenAI Responses API streaming adapter (`OpenAIResponsesProvider`), latest GPT-6 catalog & generation-aware selector (`DEFAULT_MODEL_ID='gpt-6.2-sol'`, `DEFAULT_ROLE_MODELS`, 1.05M context limits, model strengths/tradeoffs guide for Coordinator), and cache-friendly `composeRolePrompt` with deterministic tool sorting and `prompt_cache_key`.
- **`packages/workspace`:** Git worktree manager (`GitWorkspaceManager`), single-flight `IntegrationQueue`, `ToolGateway` (including `writeWorkspaceFile` with recursive directory creation, role-scoped `writeRuntimeDocument` under `.agent-idea/docs/`, and sandboxed `runCommandWithTelemetry`), OS sandbox runner (`sandbox.ts`, `windows-sandbox.ts`, native `win-appcontainer-sandbox.c`), and QEMU/KVM emulator runner (`qemu-emulator.ts`).
- **`packages/capabilities`:** `CapabilityRegistry`, stdio/HTTP MCP client (`McpClientManager`), filesystem-backed `SkillManager`, and built-in feature catalog (`builtin-features.ts`).
- **`packages/memory`:** Versioned per-role memory companions (`MemoryStore` with disk `exportSnapshot`/`importSnapshot` persistence under `<appDataRoot>/memory/<projectId>.json`), asymmetric role allowlists, two-stage recall (`RecallEngine`), and transitive forgetting.

## Applications

- **`apps/backend`:** Supervised Node.js child process communicating over private inherited IPC (`ipc-server.ts`, `onboarding.ts`, `live-tool-runner.ts`, `session-compactor.ts`). Runs the DAG parallel milestone wave scheduler with bounded per-milestone retry caps, mid-pipeline scoped REFORM, per-session context compaction & memory reflection, real `builtin.apply_patch` / sandboxed `builtin.workspace_exec` / `builtin.qemu_emulator` / `builtin.web_search` / `builtin.code_interpreter` / `builtin.image_generation`, and monotonic `RUNTIME_EVENT` push emission.
- **`apps/desktop`:** Electron main/preload (`contextIsolation: true`, `nodeIntegration: false`, `runtime:event` push relay) and modular Vue 3 + Pinia UI (`App.vue`, `SidebarProjects.vue`, `TopMenuBar.vue`, `ChatPane.vue`, `ActiveWatchPane.vue` / `능동 관찰`, `PipelinePane.vue`, `SessionObserverPane.vue`, `CapabilitiesPane.vue`, `SettingsPane.vue`, `InspectorDrawer.vue`, `ModalsOverlay.vue`).
