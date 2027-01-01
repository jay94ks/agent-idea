# Implementation Status & Traceability

[한국어 (Korean)](docs/ko/IMPLEMENTATION_STATUS.md) · [Milestones](../MILESTONES.md) · [README](../README.md)

## Current Verification Summary

- **Monorepo Build (`corepack pnpm -r build`):** All 9 workspace packages (`contracts`, `persistence`, `model-openai`, `workspace`, `capabilities`, `memory`, `runtime`, `backend`, `desktop`) build cleanly (including Vite bundle with `three` and `echarts`).
- **Desktop Typecheck (`corepack pnpm --filter @agent-idea/desktop typecheck`):** Passed with zero errors.
- **Automated Test Suite (`corepack pnpm test`):** **15 test files, 62/62 tests passing** (`vitest.config.ts` `testTimeout: 30000`). Includes regression tests for nested `intake.propose` `REVISE` normalization, `documents.list` / smart `documents.read`, tokenized multi-word `MemoryStore.search`, orphaned `RUNNING` session recovery, automatic `SUPERSEDED` milestone transition on `plan.propose`, legacy raw-JSON checklist sanitization on `PROJECT_REOPEN`, and `WORKSPACE_SYNC_TO_SOURCE` (excluding `.git`/`.agent-idea`).
- **Desktop UI & Live Runtime Verified (Live Electron `AGENT_IDEA_UI_CONTROL=1` on `miner`):**
  - EN-default UI, live KO toggle + restart persistence, `Active Watch` Three.js `WebGL 3D` topology + dual ECharts containers, categorized `Memory` explorer (241 live entries), `Sync to Folder` button, and `ChatPane` `STOPPED` warning banner with one-click `RESUME`.
  - Live OpenAI 5-role pipeline (`TRUSTED_HOST_EXECUTION`, `EN Think · KO Report`): sanitized legacy JSON checklist subjects on load, reused all 6 warm role sessions (`exec-*-slot-1/2` `reuseCount: 2`, `rev` `reuseCount: 2`, `rep` `reuseCount: 3`), wrote `ms-v3-1.baseline.test.js` (6.7KB), issued `Review Verdict: PASS`, published `reportKind: FINAL`, and synced **9 files** cleanly to `/home/jay94ks/miner`.
  - Observed real OpenAI prompt-cache hit rate: **357,546 / 730,987 input tokens (~49% overall; `conv` 62%, `exec-slot-1` 55%, `exec-slot-2` 54%, `rev` 50%)**.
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
