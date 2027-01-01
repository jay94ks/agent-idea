# Remaining Milestones & Next Steps

[한국어 (Korean)](docs/ko/MILESTONES.md) · [Implementation Status](docs/IMPLEMENTATION_STATUS.md)

Completed Phase 1 (`M1A`–`M1D`) and Phase 2 (`M2.1`–`M2.3`) milestones have been removed from this roadmap. All 12 test suites (41 tests) and full monorepo builds are passing.

Below are the remaining tasks ready for execution.

---

## M3.1 — Windows Native Packaging & Smoke Test

**Goal:** Build and verify the Windows x64 installer and native AppContainer runner on a Windows host.

- Run `corepack pnpm build:win` on Windows x64 using `apps/desktop/electron-builder.yml`.
- Smoke-test `agent-idea-win-sandbox.exe` under real Windows AppContainer isolation (`--writable`, `--ro-mount`, `--allow-network`).
- Verify `windows-hypervisor` (`.wsb`) and `sandboxie-plus` launches on Windows 11.

## M3.2 — Live OpenAI Golden Suite (`test:live`)

**Goal:** Validate real OpenAI Responses API behavior across the 8 Golden Suite scenarios in [IMPLEMENTATION.md §13.1](IMPLEMENTATION.md#131-live-golden-suite).

- Run `OPENAI_API_KEY=sk-... corepack pnpm test:live` with explicit budget authorization.
- Record actual token usage, prompt cache hit rates (`cachedTokens / inputTokens`), and tool-calling latency in [Implementation Status](docs/IMPLEMENTATION_STATUS.md).

## M3.3 — Automated Desktop UI Verification (Playwright)

**Goal:** Add repeatable headless/headed Electron UI tests covering end-to-end user flows.

- Add Playwright Electron tests for:
  - Opening empty and existing Git project folders
  - Configuring API key, Application-Wide defaults, and Project-Wide overrides in the Settings dialog
  - Switching MDI tabs, splitting panes, inspecting Session Observer timelines, and Stop/Resume controls

## M3.4 — Strict Container Egress Firewalling

**Goal:** Enforce host allowlists at the network layer inside Docker and containerd sandboxes.

- Pair `networkMode: 'allowlist'` (`allowedHosts`) with an outbound proxy or iptables/nftables sidecar rule inside the container namespace so unlisted hosts are blocked at the kernel/socket level rather than relying only on environment policy.

## M3.5 — Live Adaptive Memory Companion Wiring

**Goal:** Connect `packages/memory` into the live backend session loop and desktop UI.

- Wire `MemoryStore`, `CompanionScheduler`, and `RecallEngine` into `apps/backend` (`CHAT_SEND` / `BackendIpcHandler`) so primary roles receive advisory recall and memory patches persist per project.
- Add read-only memory companion timeline and `memory.dismiss` / `memory.search` controls in `apps/desktop`.
