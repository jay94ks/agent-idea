# Architecture Overview

[한국어 (Korean)](docs/ko/ARCHITECTURE.md) · [README](../README.md) · [Security](SECURITY.md)

Agent Idea is built as a TypeScript modular monolith across `packages/*` and `apps/*`:

## Core Packages

- **`packages/contracts`:** Shared Zod schemas, `LiveEvent`, `SessionEnvelope`, `Clock`/`FakeClock`, proposal DTOs (`IntakeProposal`, `PlanProposal`, `ReviewVerdict`, `AssignmentBrief`), and `StatusProjection`.
- **`packages/persistence`:** Local SQLite journal and snapshots (`SqliteStore` with WAL mode, `PersistenceWorker` with bounded queues and contiguous ACK tracking).
- **`packages/runtime`:** In-memory deterministic runtime (`ProjectRuntime`, `RecoveryManager`, `MessageRouter`, `DagScheduler`, `HierarchicalBudgetAllocator`, `EffectGateway`, intake/review/feedback engines, and `evaluateReanchor`).
- **`packages/model-openai`:** OpenAI Responses API streaming adapter (`OpenAIResponsesProvider`), live model catalog fetcher, and cache-friendly `composeRolePrompt` with deterministic tool sorting and `prompt_cache_key`.
- **`packages/workspace`:** Git worktree manager (`GitWorkspaceManager`), single-flight `IntegrationQueue`, `ToolGateway`, OS sandbox runner (`sandbox.ts`, `windows-sandbox.ts`, native `win-appcontainer-sandbox.c`), and QEMU/KVM emulator runner (`qemu-emulator.ts`).
- **`packages/capabilities`:** `CapabilityRegistry`, stdio/HTTP MCP client (`McpClientManager`), filesystem-backed `SkillManager`, and Codex-aligned built-in feature catalog (`builtin-features.ts`).
- **`packages/memory`:** Versioned per-role memory companions, asymmetric role allowlists, two-stage recall, and transitive forgetting.

## Applications

- **`apps/backend`:** Supervised Node.js child process communicating over private inherited IPC (`ipc-server.ts`, `onboarding.ts`, `live-tool-runner.ts`), persisting `projects.json` and `settings.json`.
- **`apps/desktop`:** Electron main/preload (`contextIsolation: true`, `nodeIntegration: false`) and modular Vue 3 + Pinia UI (`App.vue`, `SidebarProjects.vue`, `TopMenuBar.vue`, `ChatPane.vue`, `SessionObserverPane.vue`, `CapabilitiesPane.vue`, `SettingsPane.vue`, `InspectorDrawer.vue`, `ModalsOverlay.vue`).
