# Implementation Status & Traceability

[한국어 (Korean)](docs/ko/IMPLEMENTATION_STATUS.md) · [Milestones](../MILESTONES.md) · [README](../README.md)

## Current Verification Summary

- **Monorepo Build (`corepack pnpm -r build`):** All 9 workspace packages (`contracts`, `persistence`, `model-openai`, `workspace`, `capabilities`, `memory`, `runtime`, `backend`, `desktop`) build cleanly.
- **Desktop Typecheck (`corepack pnpm --filter @agent-idea/desktop typecheck`):** Passed with zero errors.
- **Automated Test Suite (`corepack pnpm test`):** **15 test files, 54/54 tests passing** (deterministic `ScriptedTestProvider` + real SQLite + disposable Git + stdio/HTTP MCP + System Sandbox + Windows adapter + QEMU emulator + GPT-6 catalog & pros/cons + `MemoryStore` snapshot persistence + session context compaction + `RUNTIME_EVENT` push + role-scoped runtime docs + real `apply_patch` / sandboxed `workspace_exec` tests).
- **Manual / Pending Gates:** See [MILESTONES.md](../MILESTONES.md) (`test:live` and Windows host NSIS `build:win`).

## Kernel Invariant Traceability Matrix

| Invariant | Description | Test File / Suite | Status |
|---|---|---|---|
| `INV-01` | No new mediated effect after relevant authority is revoked | `packages/runtime/src/kernel.test.ts`, `packages/workspace/src/workspace.test.ts` | `PASS` |
| `INV-02` | Obsolete attempts cannot satisfy current intent | `packages/runtime/src/kernel.test.ts`, `packages/runtime/src/reanchor.test.ts` | `PASS` |
| `INV-03` | Committed transitions replay identically | `packages/runtime/src/kernel.test.ts`, `packages/persistence/src/persistence.test.ts`, `packages/runtime/src/m2-resilience.test.ts` | `PASS` |
| `INV-04` | Published candidate equals reviewed candidate | `packages/workspace/src/workspace.test.ts` | `PASS` |
| `INV-05` | One owner per scope | `packages/runtime/src/kernel.test.ts`, `packages/runtime/src/m2-resilience.test.ts` | `PASS` |
| `INV-06` | Waits do not unnecessarily retain permits | `packages/runtime/src/kernel.test.ts` | `PASS` |
| `INV-07` | Roles cannot grant themselves authority | `packages/runtime/src/kernel.test.ts`, `packages/capabilities/src/capabilities.test.ts` | `PASS` |
| `INV-08` | Memory cannot modify binding intent | `packages/memory/src/memory.test.ts`, `packages/model-openai/src/openai-provider.test.ts` | `PASS` |
| `INV-09` | Concurrent requests/retries cannot bypass budget admission | `packages/runtime/src/kernel.test.ts` | `PASS` |
| `INV-10` | Binding intent has source evidence | `packages/runtime/src/semantic.test.ts` | `PASS` |
| `INV-11` | Mediated disclosures preserve inherited restrictions | `packages/workspace/src/workspace.test.ts` | `PASS` |
| `INV-12` | No false completion | `packages/runtime/src/semantic.test.ts`, `tests/integration/demo-e2e.test.ts` | `PASS` |
