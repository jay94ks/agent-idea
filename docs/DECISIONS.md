# Architectural & Implementation Decisions

Concrete implementation choices and tunable defaults recorded prior to implementing each affected slice, per [AGENTS.md](../AGENTS.md) and [IMPLEMENTATION.md §13.1](../IMPLEMENTATION.md#131-live-golden-suite-phase-1-deliverable).

---

## Slice 1A — Runtime Kernel

### D-1A-01: Node.js LTS, Package Manager & SQLite ABI
- **Node.js:** `v20.20.2` (LTS, Module ABI `115`). `node:sqlite` is not available in Node 20, so `better-sqlite3` is used inside `packages/persistence` (and `apps/backend` persistence worker only—never loaded in Electron main or renderer).
- **Package Manager:** `pnpm` (via `corepack pnpm`) with workspace protocol (`workspace:*`).
- **SQLite Configuration:** WAL mode (`PRAGMA journal_mode = WAL`), `PRAGMA foreign_keys = ON`, `PRAGMA busy_timeout = 5000`, `PRAGMA synchronous = NORMAL` (or `FULL` on explicit durable barriers if configured). All database writes run in `PersistenceWorker` (dedicated async/worker boundary, never blocking the `ProjectRuntime` event loop).

### D-1A-02: Journal Batching, Backpressure & Contiguous ACK Protocol
- **Bounded Backlog:** Max `1024` pending records (or `16 MiB` serialized payload) in `PersistenceWorker` queue.
- **Reserved Capacity:** Reserve `128` slots exclusively for `DURABLE` and `CONTROL` (`STOP`/`REVOKE`) records. `JOURNALED` traffic is backpressured before `journalSeq` assignment when non-reserved capacity (`896` slots) is full.
- **Batching & Flush:** Target batch size `64` records or `20 ms` max batch age (configurable). Any `DURABLE` record wakes and flushes the writer immediately.
- **Contiguous ACK:** `journalSeq` is assigned monotonically at admission (never to `EPHEMERAL` events). `PersistenceWorker` commits batches in a single SQLite transaction and acknowledges only the highest **contiguous** committed `journalSeq`.
- **Two-Phase Durable Reducer:** Binding mutations stage an immutable `PendingMutation` + temporary `ScopeFence` before `journalSeq` assignment, revalidate preconditions at admission, and apply deterministically once upon contiguous commit ACK. Unknown commit outcomes retain the fence and reconcile against the committed journal prefix before clearing.

### D-1A-03: Adaptive Debounce Defaults
- **First actionable request:** `1000 ms` default quiet window (tunable `0–2000 ms`).
- **Burst extension:** Additional actionable messages within `4000 ms` (or typing signal) extend the quiet window by `4000 ms` from the last activity, capped at a hard `15000 ms` deadline from the first actionable request in the batch.
- **Typing expiry & bypass:** Typing signal expires after `3000 ms` without refresh. Urgent/control commands (`STOP`, `PAUSE`, `CANCEL`) and explicit dispatch-now bypass debounce immediately.
- **Clock:** Monotonic fakeable `Clock` interface for deterministic testing; wall-clock deadlines persisted for recovery.

### D-1A-04: Hierarchical Budget Allocator
- **Hierarchy:** `Application -> Project -> WorkGroup -> Execution` (all ancestors checked atomically in a single serialized allocator before granting any reservation).
- **Reservation & Settlement:** Reserve conservative max input + output cap + tool limits before dispatch; persist reservation intent before billable/external calls. Settle idempotently on actual usage; return only known unused amounts. Unknown outcomes retain the conservative reservation until reconciled.
- **Control/Status Allowance:** Separate reserved allowance for intake, read-only status, reporting, and recovery so background exhaustion cannot starve user control.

### D-1A-05: Direct Safety Control & Effect Admission Boundary
- **Dual Fences:** `IntentFence` (checklist `intentGeneration`, `milestoneRevision`, `executionEpoch`) and `SafetyFence` (`safetyEpoch`, incremented immediately on `STOP`/`PAUSE` admission).
- **Effect State Machine:** `PREPARED -> DISPATCH_AUTHORIZED -> DISPATCHED -> SUCCEEDED | FAILED | CANCELLED_BEFORE_DISPATCH | CANCEL_REQUESTED | UNKNOWN`. Final check + synchronous transport handoff are serialized against control admission.

---

## Slice 1B — Semantic Organization

### D-1B-01: Canonical Tool Profiles & OpenAI Responses API Support
- **Canonical Profiles:** Fixed versioned profiles (`frontdesk-intake`, `coordinator-plan`, `executor-workspace-rw`, `reviewer-readonly`, `reporter-readonly`) with identical deterministic tool serialization and `tool_choice.allowed_tools` narrowing (or `tool_choice: 'none'` when disabled) without mutating the stable prefix.
- **Provider Settings:** `OpenAIResponsesProvider` uses the official `openai` Node SDK (`responses.create`), streaming enabled, `store: false` by default where supported, explicit handling of incomplete/refusal/rate-limit/error events, and exact `call_id` correlation for function-call outputs.
- **Prompt Caching Composition:** Deterministic prefix order `Constitution -> Role Contract -> Project Conventions -> stable Pinned Docs`; dynamic `StatusProjection`, `AssignmentBrief`, `WorkingContext`, and `LatestTurn` placed strictly in the suffix.

### D-1B-02: Live Golden Suite (`test:live`) Budget & Policy
- **Manual Opt-In Only:** Executed only via explicit `test:live` invocation with `OPENAI_API_KEY` set; never run in default CI.
- **Budget Bounds:** Max `8` scenarios, per-scenario cap `8` model turns / `30,000` tokens / `60 s`, and total suite cap `200,000` tokens.
- **Evaluation:** Evaluates behavioral invariants (state transitions, generation fencing, role boundaries, evidence) rather than exact prose. Unrun runs are explicitly reported as `NOT RUN`.

### D-1B-03: Review Tiers & Bounded Rework Defaults
- **Tiers:** `LOW` (deterministic readiness + lightweight `RESULT`, no `PLAN`/`PREFLIGHT` model calls), `STANDARD` (combined `PLAN`/`PREFLIGHT` when inputs exist + `RESULT`), `HIGH_ASSURANCE` (separate `PLAN`, `PREFLIGHT`, `RESULT`, no automatic downgrade).
- **Rework Caps:** Default max `2` corrective rounds per stable work-attempt group (`3` total including initial verdict), with at most `1` Controller-approved continuation of up to `2` rounds on genuinely new independent blockers (hard cap `4` corrective rounds).

---

## Slice 1C — Workspace, Git Integration & Security

### D-1C-01: Windows Short Worktree Root & Cleanup Strategy
- **Short Managed Root:** Configurable managed worktree root (defaulting to a short local directory outside deep AppData nesting) with repository-local `core.longpaths = true` when supported—never mutating global Git or OS registry settings.
- **Locked-Handle / EBUSY Cleanup:** Bounded retry with exponential backoff (`3` attempts: `50 ms`, `150 ms`, `400 ms`), followed by durable deferred-cleanup records reconciled on reopen after verifying worktree ownership, inactive lease/reservation, and canonical path containment.

### D-1C-02: Integration Queue Reservation & Contention Policy
- **Single-Flight Per-Ref Queue:** Short per-ref reservation covers deterministic `HEAD` read, staging/fast-forward check, and final `git update-ref` CAS publication only—always released before any LLM call, human wait, or conflict resolution.
- **Progress Fairness:** Count `HEAD`-movement displacements separately from review findings. After `2` displacements, an eligible oldest dependency-ready candidate may request one `120 s` (configurable) bounded stabilization window per stable group.

### D-1C-03: Execution Modes & Coarse Information-Flow Boundary
- **Default `RESTRICTED`:** Disables arbitrary shell commands, repository scripts, Git hooks (`-c core.hooksPath=/dev/null`), unsafe external filters, and untrusted stdio MCP.
- **`TRUSTED_HOST_EXECUTION`:** Explicit per-project opt-in for approved build/test commands under host OS identity, with documented host-level limits (not an OS sandbox).
- **Information-Flow Tainting:** Artifacts, inputs, and messages carry `classification` (`PUBLIC | INTERNAL | RESTRICTED | SECRET`) and `allowedDestinations`. Derivatives inherit the intersection of allowed destinations and most restrictive classification; unknown classification denies external egress (`INV-11`).

---

## Phase 2 — Resilience & Adaptive Memory

### D-2.1-01: Live Ownership Transfer/Split & Snapshot Compaction
- **Cutover Cursor `(h, c]`:** Handoff manifest pins durable journal cursor `h` and unresolved request IDs. Messages arriving during handoff are buffered/journaled after `h`; ownership commit records cutover cursor `c` and increments `ownershipEpoch` atomically with routing switch. Successor applies through `h`, replays `(h, c]` in order, and drains post-cutover arrivals deduplicated by envelope ID.
- **Snapshot Compaction:** `SqliteStore.compactJournalUpTo(projectId, seq)` deletes `journal_entries` with `journal_seq <= seq` only after verifying a valid checksummed `RuntimeSnapshot` exists at `>= seq`, while never deleting `effect_records` or `budget_reservations`.

### D-2.2-01: Adaptive Memory Scoring & Transitive Forgetting
- **Two-Stage Recall:** Stage 1 retrieves at most `8` candidates with deterministic ID tie-break; Stage 2 maps discrete rubric labels (`NONE=0.00`, `LOW=0.30`, `MEDIUM=0.65`, `HIGH=0.95`) for `R`, `I`, `C`. Gates: `R >= 0.45`, `C >= 0.50`, `I >= 0.25`, and `A = D * (0.35*R + 0.20*S + 0.30*I + 0.15*C) >= 0.60` (initial `S = 0.50`). Top-K = `3`.
- **Cooldown `D`:** `D = 1` if no prior spontaneous injection for the cue family; else `D = 0` for `n <= 2` completed eligible primary turns, and `D = min(1, (n - 2) / 4)` for `n > 2`.
- **Transitive Forgetting:** `DERIVATION_INVALIDATE` bumps `memoryValidityEpoch` immediately, tombstones affected IDs, and traverses reverse provenance edges (`derivedFromRefs`) to quarantine/invalidate summaries, associations, and queued `CognitiveSignal`s before composition and dispatch.

### D-2.3-01: Feature-Flagged Utility Adaptation & Evaluation
- **Flags:** `enableUtilityAdaptation`, `enablePassiveDecay`, `enableIdleConsolidation`, and `enableExperienceExperiments` are explicit opt-in flags (default `false` in core memory tests).
- **Adaptation:** `S_next = (1 - 0.1) * S + 0.1 * U` for observed `U in [0,1]`; passive exposure penalty `S_next = max(0.05, 0.98 * S)` after `3` eligible injections without attributable use (max once per 24h per cue family).

### D-2.4-01: Windows Packaging (`electron-builder` NSIS)
- **Target:** Unsigned Windows x64 NSIS installer (`apps/desktop/electron-builder.yml`) bundling `apps/desktop/dist`, `apps/desktop/dist-electron`, and `apps/backend/dist` with Node.js LTS runtime & `better-sqlite3` native binding. Executed in `.github/workflows/ci.yml` on `windows-latest`.

---

## Multi-Domain Deliverable Verification

### D-2.5-01: Multi-Domain Verification Profiles & Sandboxed Test Harnesses
- **Profiles:** Extend `deliverable.inspect` and `deliverable.verify` beyond Web/HTML to cover `web`, `cli`, `api-service`, `library`, `desktop-gui`, `firmware-os`, `data-ml`, and `docs-assets`.
- **Zero-Execution Static & Artifact Checks:** JSON/notebook parsing, JS syntax, SVG/XML well-formedness, Markdown relative link checks, and magic-byte/dimension checks (PNG/JPEG/GIF/WebP/PDF/WASM/ELF/PE/GLB/SQLite/ZIP) run inside `ToolGateway` containment in **both** `RESTRICTED` and `TRUSTED_HOST_EXECUTION` modes without executing workspace code.
- **Sandboxed CLI & Ephemeral HTTP Service Checks (`TRUSTED_HOST_EXECUTION` only):**
  - `cliChecks` pipe optional `stdin` through `ToolGateway.runCommandWithTelemetry` with clamped `timeoutMs` (`1000–60000 ms`) and capture non-zero exits cleanly for exit-code, stdout/stderr, JSONPath, and created-file assertions.
  - `serviceCheck` runs an ephemeral Node HTTP verification harness inside the sandbox (bringing up private loopback `lo` inside `linux-unshare -r -n`, binding an OS-assigned `127.0.0.1` port, passing config via `stdin` to avoid shell injection, zero host port exposure, and guaranteed child shutdown).
- **Graceful Degradation:** Missing optional toolchains or QEMU binaries degrade cleanly to `UNAVAILABLE` (`WARN`) rather than crashing verification or fabricating `PASS` (`INV-12`).
