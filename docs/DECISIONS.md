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

## M4 — Maintenance and the miner example

### D-4.1-01 — Bounded verifier reads

Keep binary reads behind the same workspace and fence checks as text reads. Use actual bounded reads for large previews (2 KiB header for files over 2 MiB, at most 200,000 UTF-16 units displayed) and artifact probes (2 MiB). Reuse the bytes for small text, image and ZIP checks. Retain whole-document validation for JSON and XML. Refuse ZIP inspection above 64 MiB or with a missing or incomplete central directory. A prefix cannot prove an archive valid. Measure bytes read on a fixed local file and test the limits without wall-clock thresholds.

### D-4.2-01 — Resume miner in this repository

Use `examples/miner` as the working tree for Starlight Minesweeper. Preserve the source and the later managed 3D revision before moving. Keep the example independent of pnpm workspaces, use a local CommonJS boundary for its existing Node tests and exclude generated packages and runtime data from Git. Use the production skin definitions and HTML references to verify the offline asset list. Never import prior session state into tests.

### D-4.3-01 — Offline preview acceptance

Bundle directly referenced local HTML frames as escaped `srcdoc` with their existing attributes and sandbox restrictions. Limit expansion to one level and four frames, report unresolved local dependencies, and never grant additional file or network access. Exercise the real game entry at desktop and mobile sizes. An initial page load alone does not establish the result of an asynchronous interaction test.

Fixtures may set `data-agent-verify="pending"` on the document element and finish with `pass` or `fail`. Electron waits within the existing host timeout. A missing terminal result after opting in, a failure or a timeout fails verification. A pass still requires normal browser checks and requested assertions.

The WSL software GPU run took 18.8 s. Default only opted-in pages to the existing 30 s browser ceiling. Keep 12 s for ordinary pages and honor shorter requests. Allow the private host RPC 35 s for browser verification including window creation and result transfer. Missing browser support yields `UNAVAILABLE` and a warning for opted-in pages.

### D-4.4-01 — Active Watch loading

Load the topology and graph components on demand with Vue async components. Register only the graph, line, bar, tooltip, legend, grid and Canvas modules used by Active Watch. Keep the existing default view and compare the production Vite entry and deferred chunks separately. Test mounting and switching modes before claiming a UI improvement.

### D-4.5-01 — Game shading methodology and example

Ship `3d-game-shading` as a read-only methodology package with local links and a GLSL ES helper. Keep its full text out of role prompts. In miner the directional light and normal are constant across a triangle. Compute one palette band per face before rasterization, retain the existing display palette, and send clip position and shaded color to WebGL. The Canvas path uses the same band. Smooth materials still need interpolated normals for per-fragment lighting.

### D-4.6-01 — UI readability is the first acceptance gate

Prioritize usable workspace height, legible conversation and code, keyboard access, visible execution mode and direct Stop/Resume. Consolidate repeated tab actions in one keyboard-accessible picker. Keep long paths available via titles. Use 15 px conversation text, 13 px code and controls, 12 px secondary labels and explicit foreground/background pairs in both themes. Check Korean and English with a narrow window and long content. For miner check clue size, flag contrast, focus and retry placement at both target sizes. Keep the hidden verification window rendering frames while an opted-in asynchronous test runs, within its timeout.

Size Watch cards by pane width. Fit the unzoomed game board using the projected bounds of the slabs with a 12 CSS pixel inset at normal sizes. Explicit zoom and follow may crop the board. Keep the full bytes of explicitly referenced images in HTML bundles. The 2 MiB probe cap applies only to inspection, not asset delivery.

### D-4.8-01 — Exercise Agent Idea through miner

Use Agent Idea's actual Electron chat, supervised backend and managed copy for miner changes. Follow [role grants](../IMPLEMENTATION.md#84-role-grants). Conversation captures goals. Coordinator plans. Only assigned executors may create assets. Reviewer inspects evidence independently. Reporter distinguishes code, assets, builds, renderer output and source delivery. Verify changes in the managed copy before applying reviewed paths. Keep existing runtime budgets and stop controls. The current authorization covers live miner work and image generation without an additional attempt count. It does not authorize unrelated live suites.

Replace the retired image model using the [deprecation list](https://developers.openai.com/api/docs/deprecations) and [Images API guide](https://developers.openai.com/api/docs/guides/image-generation). Request PNG from `gpt-image-2.5-sunburst`. Accept base64 PNG bytes with dimensions and an end chunk, never an unverified URL. Reject empty responses, existing targets and revoked dispatches. Provide an explicit output path in the tool schema. Keep the existing WebGL and Canvas entry working while testing native Vulkan separately.

### D-4.8-02 — Preserve source intent across the five sessions

The first miner run reduced `{originalMessage, context}` to “Checklist item”. The resulting review covered documents only. Bind new live checklists and revisions to the actual chat message ID. Use its text as evidence for planning and review, independent of mutable specification documents. Never use a model echo to authorize an action. Block final publication on incomplete or obsolete targets. For explicit implementation work also require evidence of a successful workspace operation. Treat standalone image creation as an edit. A successful write is necessary evidence in this case and still requires independent review. Keep the original failure in the ledger.

### D-4.8-03 — Make long live runs readable

Open chat at the latest message. Follow updates while the reader is near the bottom, preserve their position while they read earlier messages and provide a keyboard-accessible jump to the latest message. Show failed and running tool steps distinctly, including the count of failures on a collapsed step list. Keep the review verdict separate from tool success. Check the built renderer against a mixed-status fixture in both locales.

### D-4.8-04 — Test the seven registered features and close authority gaps

Drive enabled features through the miner UI where the role permits it. Test command execution and emulation separately with disposable, explicitly trusted fixtures. Never grant host execution to miner. Keep the live result, local fixture, denied path and untested cases distinct. Check invocation against the current role and project switches. Require provider tool-call evidence before recording search or Python execution. Keep provider error bodies private.

The second review ran out of tool rounds. Reserve the last existing review round for a structured verdict. An absent verdict cannot pass. Reporter submissions must never complete checklists or milestones. Reject a final success unless the controller has already completed every target. Check actual changes independently of tool invocation.

Include dynamic artwork up to 8 MiB per file within the prior aggregate scan allowance of 30 × 512,000 bytes. Resolve local CSS image references against the sheet path. Avoid copying a parent's unused dynamic image map into a child-only preview wrapper. Keep unavailable images observable.

### D-4.8-05 — Discover the current tool contract

In miner, Executors tried both `deliverable.verify` and `deliverable:verify` and received six lookup failures marked “Described capability”. Resolve canonical tool descriptions from the same role profile used for dispatch. Expose the real browser assertion fields. Keep discovery separate from grants and reject calls absent from the current turn's tools. Avoid asking an executor to make incidental source edits on a verification-only milestone. Distinguish a successful command from an actual source delta.

### D-4.8-06 — Keep corrective evidence current

The second executor attempt ran Python and verified the game, but a previous auto-generated handoff still said the calculation was missing. Allocate a distinct reference per attempt and retain the latest steps for the fallback. Keep the active reference on the milestone. Send only current handoffs as report inputs. A fresh rerun of the expanded two-renderer, two-viewport fixture reached the host's fixed 30 s deadline twice. Keep the 30 s default, accept explicit requests up to 90 s for pending fixtures, retain the 30 s ordinary ceiling and align the IPC deadline with the requested time plus transfer overhead. A timeout is still a failure.

### D-4.8-07 — Preserve interactive preview state across telemetry updates

An open game card repeatedly displayed “Bundling preview” as the live pipeline pushed new copies of the same messages. Observe the project, widget identity, kind and entry path as individual values. Preserve the sandbox and game state during unrelated pushes. Refresh on explicit reload or a target change and discard stale asynchronous results. Display verification badges only for matching evidence. Use an IPC counter and a stateful iframe in the renderer regression.

### D-4.9 — Deliver a selected GLB through the same chat as a visual reference

Use a bounded file picker batch (8 files, 16 MiB per batch). Show the transmission policy before sending. Store the original bytes in a project-specific immutable store and link each manifest to a unique source message before intake. Retain hashes, decoded sizes, MIME and scope in history. Only reference images and supported documents may enter the Conversation provider as content. A GLB is opaque local data. Check its container header, avoid model interpretation and expose only its manifest to planning. Reject invalid batches rather than silently dropping an attachment. Folder intake and large-file streaming remain separate §9.1 work.

Offer `attachments.import_model` only for an Executor assigned a current checklist linked to the input. Recheck project, source, generation, stop state and hash. Write through ToolGateway with create-only semantics under assets, accepting exact retries. For file-based web delivery, optionally generate an offline base64 script from the same bytes. Keep both out of model text reads. Preserve originals across restarts. Test dispatch with denied roles, changed bytes, stale scopes and an offline browser. Require the game to use the attached asset and movement, not merely display the name of a file.

Tripo export uses meshopt compression. Build an opt-in classic script from the desktop's pinned Three.js, GLTFLoader and MeshoptDecoder at build time. Preserve the MIT notices. Restrict loader dependencies to embedded resources. Ship it only with explicit offline model imports. The game Executor owns projection, animation state, controls, fallbacks and verification.

### D-4.9-02 — Discovery and concurrent replies

The first mixed live message succeeded but Conversation described the Executor importer as missing. Publish a role-qualified description for discovery, keep invocation assignment-bound and recheck at dispatch. A separate renderer IPC request reported “reply was never sent”. The supervisor indexed pending callbacks by caller IDs based on milliseconds. Two same-ID requests can orphan the first promise. Allocate a private transport ID for each request and restore the caller's ID on response. Exercise the collision independently. The live error alone cannot identify the abandoned request.

### D-4.9-03 — Make remaining Executor rounds visible

One Executor wrote a temporary rig probe after extensive discovery and ran out of tool rounds. Its status and memory still claimed a submitted handoff and completion. Signal the halfway point and last two rounds, retain the existing bound and provide the assigned evidence again on a nudge. Distinguish a generated evidence summary from an Executor-authored handoff, and record an attempt pending review. Keep role document writes in ToolGateway. A probe alone cannot prove the acceptance criteria. Include a regression for a close-up where the model was animated correctly but the nearest rendered pixel missed its tile anchor by 56 CSS pixels.

### D-4.10 — Plan game content with existing roles

Add three small runtime skills for the design brief, balance and playtest, plus one linked methodology and an explicitly hypothetical example. Reuse the existing Conversation, Coordinator, Executor, Reviewer and Reporter roles. A planning-only request does not authorize changing gameplay. Treat modeled outcomes, scripted observations and human feedback separately. Recheck enabled skills at read time and reject another project's package even when the caller knows its ID.

### D-4.11 — Verify stylized destruction and character readability

Ask Agent Idea to split actual posed triangles, cap the two cut faces with a visible interior material and draw the pieces using the same board projection. Keep the board intact. The updated request retains settled pieces until restart. Only transient sparks expire. Test cut topology separately from gravity, rotation, inter-piece support, sleep, accessibility and reset. Preserve the user-selected GLB. Compare character highlights and silhouette against clue visibility at phone and desktop scales. A particle overlay or changing a HUD label cannot establish geometry slicing.

### D-4.12 — Narrow observer and long text

At 1024 px, a 281 px observer detail pane had 1760 px of horizontal content. Let the actual pane width control stacking. Wrap IDs, translated labels and paths at available break points. Keep preformatted code independently scrollable. Cap the height of the attachment list so the editor and submit button stay accessible.

### D-4.13 — Keep changed requests distinct from older waves

The pile-up requirement arrived during Executor work. Counting a rolling ten-entry notice list misses updates once full. Compare source checklist generations directly, including new items and cancellations, and regenerate assignment and review context from the linked user messages. Revalidate milestone generation and state before dispatch, handoff, review and closure. A late result cannot mark a replacement as done. Keep unrelated planning questions from automatically relaunching old work.

### D-4.13-02 — Preserve independent handoffs after a provider failure

A live Executor received ECONNRESET. The wave returned before review, leaving successful siblings waiting for a restart. Block only the affected current assignment with a provider failure marker. Do not synthesize a Reviewer verdict or replay the failed call. Review independent handoffs and tell the Reporter about missing ones. Consume revisions during replanning and coalesce new intake arriving during final reporting into one subsequent run. A project stop takes precedence.

### D-4.14 — Compare physical and stylized materials across two GPU APIs

Ask Agent Idea to adapt its existing metallic-roughness methodology in both production WebGL and the native offscreen Vulkan target. Require a comparison with the smooth direct-light response, common material parameters, protected game cues and executed draws. Preserve the original Vulkan reference images as an independent test. Compare the same material inputs instead of requiring two different board projections to match pixel for pixel. Keep browser fallback, CPU Vulkan and hardware verification separate. Do not label direct lighting alone photorealism.

### D-4.13-03 — Check plan coverage after a revision

When four material tasks arrived mid-review, the Coordinator used the replan turn to write a lighting contract. The scheduler retried an older milestone and left the new tasks unassigned. Compare changed checklist IDs and generations against live milestones after replanning. Offer one bounded corrective turn only for uncovered current work. Ignore removed and completed targets. The current fracture request supersedes the larger count and targets roughly sixteen real pieces in the deployed character.

### D-4.15 — Character lifecycle and current art direction

Bundle character production and animation guidance with linked motion and loss checks. Separate model-space locomotion, gameplay movement and screen-space evidence. The active request targets approximately 16 Luna fragments, red interiors, retained exterior colors, fixed tiles and persistent stacks. Preserve the eight-way primitive test and evaluate the actual skinned character independently. Treat planted-foot slip and final projected foot alignment as different measurements.

### D-4.13-04 — Detect interrupted Responses streams

A chat submission and a parallel Executor remained pending for several minutes without an observed tool call. The exact cause is unknown. Use a 180 s inactivity deadline for role requests, refreshed on each provider event. Preserve caller cancellation. Refuse to execute buffered calls on a partial stream or a clean EOF without a completed event. This is separate from image-tool and browser verification timeouts. Never blindly retry a tool that may already have taken effect.

### D-4.13-05 — Quit when the supervising IPC channel closes

During the interrupted live run, quitting Electron left a backend process alive under the WSL relay. Use the same synchronous shutdown and journal flush on parent disconnect and SIGTERM. Guard late replies on the closed channel. Check this with a forked backend, a referenced timer and disposable data.

### D-4.13-06 — Distinguish evidence gaps from missing implementation

After the first material review all browser fixtures passed, but the restricted Reviewer lacked independent native execution. A corrective Executor still received an instruction to write code. Reuse the existing source-change requirement and generation-specific edit evidence for both the assignment and its tool-round reminder. Require a patch when implementation is missing. For evidence-only work, inspect the current result first and patch only a demonstrated defect within scope. Preserve the independent verdict, budget, ownership checks and source-change gate.

### D-4.13-07 — Separate executor slot and session identity after failure

In the live session list, a replacement executor displayed only assignments and zero input tokens. Its tools and usage had been attributed to an archived executor with the same ID. Keep the first ID stable. When an executor is replaced, assign a fresh ID and retain its slot key for warm reuse. Recover duplicate IDs in persisted insertion order, preserving earlier IDs, event logs and accounting as recorded. Avoid reconstructing historical activity from ambiguous IDs. Do not preload archived turns into the replacement.

### D-4.16 — Retire the second playable character

The latest request replaces earlier companion switching criteria. Use Luna alone. Remove the selector, alternate assets, code paths and archive entries. Keep the original Luna model, animated and reduced-motion states, illustration, SVG and procedural fallbacks. Exercise the single-character UI and offline package, including missing portrait and disabled WebGL. Retain the earlier evidence as a historical record.

### D-4.17 — Review role prompts against actual session behavior

The miner trace exposed three recurring problems. Conversation described the Coordinator's tool as missing after successful intake. A replan produced a document without assigning work. Reviewers had to separate verified behavior from static checks and outside observations. Give each role an explicit next action, receipt and stopping condition. Keep generation checks, tool authorization and verdict gates in code. Test the intermediate submissions as well as the published answer, following [OpenAI's evaluation guidance](https://developers.openai.com/api/docs/guides/agent-evals).

Following the [guardrails guidance](https://developers.openai.com/api/docs/guides/agents/guardrails-approvals), reserve trusted instructions for application-controlled policy. Serialize project text, catalogs and contextual records as data at user priority. Preserve the ordered, reusable reference block ahead of changing turns and include it in the prefix fingerprint. See [prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching). A matching local fingerprint does not measure a provider cache hit. The live test uses the provider and tool results separately.

### D-4.18 — Preserve the evaluated artifact and trace each target

Miner measures Agent Idea's ability to deliver a game through conversation. Freeze the submitted example at audit time. The evaluator may inspect it, build it, exercise it and retain independent evidence outside its sources. Record any missing implementation. A correction requires a new Agent Idea submission and a separate result. Do not patch the specimen to improve its score.

Trace the user's intended deliverable, the task actually sent to Agent Idea and the artifact it returned separately. In this run the evaluator requested a WSL offscreen step and later restricted work to its material comparison. The clarified product requirement is a separate playable C++ Vulkan renderer. Preserve the offscreen result and mark the product requirement failed. Record the observed fallback separately from any explanation inferred from a screenshot. See the [audit](IMPLEMENTATION_STATUS.md#m418--miner-delivery-audit--2027-01-02).

### D-4.19-P — Show observed tool input activity during long turns

The live miner inspector showed the preceding workspace read while the executor remained busy for minutes. Treat tool argument activity as EPHEMERAL under RUNTIME §4. Sample only nonempty provider argument deltas, first after ten seconds of streaming and then at most every ten seconds per response using a monotonic clock. Never synthesize progress during silence. Push just the session identity and last observation time to the project inspector. Clear on termination and hide stale or stopped work. Keep this indicator out of the session timeline, saved state, tool receipts, model context and usage accounting. Only the completed response can trigger tool dispatch.

### D-4.19-F — Forward a user reference to the current assignment

In the Vulkan trial Conversation could list sessions but had no authorized route for an environment note. Use a narrow `feedback.forward` tool for an exact excerpt of the current message (up to 2,000 characters). The Controller binds a single active milestone to its original assignment and owning Coordinator. Reject ambiguous targets and stale grants. Journal the source reference before sending `USER_FEEDBACK` to that owner. The owner can relay this nonbinding reference into the assigned Executor's next normal model input without a new planning turn, capability or checklist change.

Keep a queue receipt distinct from inclusion in a provider input and from acknowledgment by the recipient. Expire unconsumed references when the live assignment ends or loses authority. Never replay advisory text into a replacement session on recovery. A retry of the same message against the same assignment must not produce a second delivery. Keep user text out of instructions, tool logs and routing receipts.

### D-4.23 — Select Grok by role and opt in to xAI media separately

Use the official Grok API, https://api.grok.com/v1, with a distinct xAI key. Use Responses for chat with storage disabled and local function dispatch. Exclude image, video, voice and multi-agent models from the role picker. Use ordinary constructive professional language, ask reviewers for evidence and a remedy, and grant no additional powers based on model choice. Keep the key, catalog and availability independent of OpenAI and Anthropic. No paid xAI verification without user approval.

Expose xAI image generation, voice synthesis (TTS) and video generation as three separately disabled executor capabilities. Require an explicit feature grant and the matching key even when another provider drives the role. Use bounded requests, validated media types and new project-local asset paths. Video submission is asynchronous. Bound polling and downloads, discard signed URLs, check current authority again before saving and never send credentials to a media host. No implicit retry of a billable submission. Test with local fixtures only.

### D-4.22 — Measure Claude on a two-character fighting game

Run a separate restricted fighter project through the desktop supervisor and ordinary chat IPC with only the Anthropic credential. Bind two local GLB files to one intake, let Agent Idea author the entire candidate and evaluate the delivered offline game with external browser input. Preserve failures and send any revision to Conversation. Keep the original miner tree unchanged.

#### D-4.22a — Revised target for fighter

The user replaced the web target with Godot and Vulkan and requested a dedicated Luna. Archive the incomplete web experiment outside the example and give the new project a fresh identity. Preflight both new Tripo inputs using a separate Godot import directory. Preserve original GLBs. Decode meshopt and dequantize only the input copies when required. Use offline=false for native imports. Agent Idea must supply the game, project settings and run instructions. Inspect a disposable project copy to keep generated editor state out of the candidate. Record Vulkan device evidence separately from the headless import result.

#### D-4.22b — Preserve progress when Claude exhausts an output window

The Claude adapter previously supplied 16,384 output tokens for all roles. Give an executor at most 32,768 or its model's lower advertised limit. Keep other roles and vendors unchanged. This is a ceiling for one response, independent of the existing round and assignment budgets.

A Sonnet executor stopped after two imports with `INCOMPLETE_RESPONSE: max_tokens`. Neither its pending tool arguments nor a receipt for queued feedback establish delivery. Discard the incomplete output. For an executor on Claude permit a single corrective request inside the existing round budget, using completed tool history and a reminder to save small files incrementally. Respect assignment changes, credentials and cancellation. A repeated incomplete response, other stop reasons or an exhausted budget must remain visible failures. Never reconstruct a partial tool call or rerun completed tools automatically.

#### D-4.22c — Retain the current assignment across partial writes

The mesh-slicing follow-up saved two helpers but the game still used neither. The executor reported an old milestone in a summary, ran low on tool rounds and wrote a handoff under a shorter name. During execution keep the live milestone and exact handoff destination visible across compaction. A saved helper is progress. Continue the remaining integration within the existing budget. Keep verification-only work distinct. The host's fallback summary cannot supply missing implementation or replace an independent check.

Preserve the entire submitted message prefix through each tool exchange. Append progress and reminders, then restore the assignment and accepted context at safe compaction boundaries. Preserve the Claude tool definitions while continuing a signed turn, including a tool-free summary with `tool_choice: none`. The gateway still permits only a verdict on the final review round. Reject unexpected calls during summarization. [Anthropic's tool-use examples](https://platform.claude.com/cookbook/extended-thinking-extended-thinking-with-tool-use) describe failures when earlier messages change. The original rejection did not identify the specific cause.

#### D-4.22d — Classify rejected requests without exposing upstream content

After the first read in the split fighter assignment, Claude returned HTTP 400. Preserve status and retry semantics. Match the SDK error locally against a fixed set of diagnostic categories for 400 responses. Expose only a static label, never the remote message, tool IDs, request, response or credential. Unknown cases retain the generic message. A category is a diagnostic hint and grants no retry.

#### D-4.22e — Deliver the submitted report

In the last fighter run the chat showed the reporter's opening intention after publication. Use the accepted `report.submit` summary as the authoritative report when no final answer follows. Keep intermediate narration out of the final report. Preserve review evidence, error handling and archived history.

### D-4.24 — Quick Explorer and a separate game synthesis trial

Start with the explicit [Quick research pilot](EXPLORER.md). Add a project-local advisory session beside Inspector. Use the five triggers, one of six inquiry targets and the user's supplied question and evidence. Fixed role prompts remain separate from untrusted text. Use one explicit role-independent model, one call with an output cap of 2,048 tokens, up to three structured suggestions, a 60-second deadline, one outstanding call per project and no retries or tools. Reserve project work tokens for bounded input and output before calling the provider. Settle from reported usage and preserve uncertain reservations. Show the model and unknown price before submission.

Except for applicable optional conventions in D-4.26, no project files, chats, lessons or other projects are attached automatically. Discard late results after revocation, cancellation or revision. An advisory result can be copied into a user draft. Only ordinary Conversation intake can create or change work. Do not treat a question as a hold, a candidate as a finding or an experiment as approved. Defer Deep, automatic recall, cross-project incubation and direct experiment execution.

After the fighter trial and an offline pilot check, create a separate example for the mixed-provider test. Supply selected game artifacts and a brief factual record of earlier lessons. Let Explorer propose the rule. Bind conversation, planning, execution, verification and reporting explicitly across Claude and OpenAI. Keep xAI chat and video off. Preserve both prior games. Verify the new interaction from an independent disposable copy and record failures.

### D-4.36 — Algorithms, state machines, character art and worlds

Offer separate catalog pairs for algorithmic thinking, state machines (FSM/HFSM), character modeling, illustration, concept design and 3D world engines. Keep procedural execution distinct from correctness and cost. Use local project documentation and selected source as design evidence, distinguish plans from existing code and avoid transferring any external source or assets. Connect the packages through worked examples, game testing, motion and rendering guidance. Check catalogs and structured cases with local deterministic tests.

### D-4.35 — Domain methods and reasoning

Add independent catalog pairs for chemistry, physics, biology, music, sound effects, scientific reasoning, inductive reasoning and software engineering reasoning. Each includes a short workflow, a longer method, a sourced worked example and a machine-readable exercise with an initial NOT RUN state. Separate hypotheticals from measurements. Use benign desk analysis of published observations for biology. Require provenance and listening evidence for sound. A methodological suggestion grants no new capability. Keep induction, deduction and abduction distinct, and make software tradeoffs and behavior-preserving changes testable. Reuse existing delivery and debugging packages. Avoid global prompt expansion beyond normal catalog metadata.

### D-4.34 — Working across WSL and Windows

Ship a discoverable `wsl-windows` skill, method, worked bidirectional example and blank verification record through the existing catalogs. Keep one authoritative source tree. Distinguish host, distribution and target explicitly, protect both source and destination roots, compare a relative file manifest before and after each test, and scope evidence to the tested environment and revision. No new execution, host access, file transfer or remote disclosure permission follows from reading the package. Test discovery, scoped reads and revocation, plus a disposable cross-filesystem round trip with spaces and Korean characters.

### D-4.33 — Preserve write receipts through Executor compaction

In Fusion, the Executor saved a nameplate fix and then reported that it had stopped before making it. Keep the last 12 successful change receipts for the current assignment independently of rolling text, each limited to 8 relative paths of at most 192 characters. Count omissions explicitly. Make it available after compaction and at final handoff, including when only documentation and checkpoint calls remain. Distinguish feedback about a prior candidate from subsequent writes. Retain no source bodies, secret values or earlier assignment history. A write receipt establishes a tool outcome only. It cannot establish current content, execution, a resolved defect or a review verdict. Keep existing tool and retry limits.

### D-4.31 — Make model file identity independently checkable

The Fusion reviewer located both GLBs but could not independently verify attachment provenance. Provide the expected attachment identities for the current review scope. Make a bounded local file digest available to the authorized reader. Return only safe metadata. Comparing a digest is evidence of byte identity, with loading, pose, motion and rendered output still separate checks.

### D-4.30 — Keep checklist metadata out of executor handoffs

The first live Fusion assignment supplied the exact HANDOFF path with a checklist ID and was refused. The next checkpoint appeared successful in the same batch. Give executors a narrower document schema, name the forbidden metadata on rejection and withhold an assigned checkpoint until its handoff has been written. Keep coordinator document generation and explicit assignment path validation intact. A diagnostic fallback is never proof of completion.

### D-4.29 — Game UI by default

Bundle a game UI method with worked cases and a reusable unmeasured test matrix. Pair it with a short executable checklist for HUD design and inspection. Use the normal package scanners, role tools, enablement and overrides. Separate screen readability, accessibility, input routing and renderer evidence. Do not grant tools through instructions. Verify package discovery and linked resources in the existing catalog tests.

### D-4.28 — Reload guidance at a safe boundary

Track a digest per canonical file per project. Coalesce saves and reconcile on access and before model rounds. Save only file hashes for detecting offline edits. On creation, change or deletion, invalidate advice and rotate the affected session context before its next model call. Shared guidance affects all project roles. A role file affects only that role. Do a forced deterministic local compact, retaining a bounded progress handoff, active assignment, delivered inputs and outstanding decisions. Drop old rolling history and cached prompts. Notify the session after compacting and resume under current authority. Never interrupt a tool pair, replay a side effect, restart a closed job, spend tokens just to compact, or clear a hold. Inspector starts a fresh context window and Quick Explorer discards stale results. The isolated guidance reviewer follows only application settings. No paid review is triggered by a file write.

### D-4.25 — Explicit read-only project references

Let a user select a separate local directory in Electron main and attach it under a short alias for this project and backend lifetime. The desktop cannot submit an arbitrary path. The headless supervisor may attach a named root explicitly. List and revoke in Project Settings. Keep the grant separate from the workspace, the skill catalog and any shell mount. Offer a read-only directory and text tool only to the five ordinary roles when roots exist. Give the model aliases, never physical paths. Treat content as untrusted evidence, enforce a bounded read, reject traversal, links, hidden or private files and reserved system paths. Revocation blocks further reads. Previously transmitted excerpts cannot be retracted. A reference cannot count as inspecting a deliverable.

### D-4.26 — Optional instructions by project and session type

Read UTF-8 files at the managed project root on each new turn. Apply `AGENT.md` first and `AGENT.<CODE>.md` second. Use CNV, CRD, EXE, REV, RPT, EXP and INS for conversation, coordinator, executor, reviewer, reporter, explorer and inspector respectively. Missing, empty, unsafe or oversized files contribute no prompt section, filename or fallback note. Read through the same bounded no-link gateway as references. Treat the text as untrusted project conventions subordinate to protected instructions. It grants no authority. Keep the developer guide `AGENTS.md` separate. File changes take effect at a safe boundary as defined in D-4.28. Each file is capped at 4,096 bytes. Include applied guidance in the identity of a cached prefix and invalidate a pending Explorer result when its guidance changes.

### D-4.27 — Isolate guidance changes from the reviewer

Attach a local review session to each loaded project. Watch only the root for guidance changes and reconcile files on access. Recompute a digest of safe contents, report which files changed, invalidate stale advice and run local checks without charging. Never send credentials, proposals or prior sessions to this reviewer. Its optional paid round uses a separate model request under the work budget, receives the current files as untrusted review data and can only return advice. It never inherits the project conventions under review, adopts changes, runs tools or supplies a product verdict. Every new version requires a fresh decision to run a model review.

Resolve the independent review model and language only from application settings. Ignore project and session overrides. Reserve and settle in the owning project's WORK budget. Reject insufficient funds before dispatch.

### D-4.20 — Mixed OpenAI and Anthropic sessions

Keep the shared ModelProvider and catalog interfaces in the existing model workspace. OpenAI Responses and Anthropic Messages have separate credentials, independent catalog freshness and per-turn provider selection. Resolve the model from the session, role and project configuration before constructing a provider. Claude IDs use Anthropic only. An unavailable explicit provider must fail visibly. Never retry a turn with another vendor's key or silently change a pinned model. Existing OpenAI model IDs, key files and settings stay compatible.

Use the [Claude model overview](https://platform.claude.com/docs/en/models/overview) as the offline baseline. Discover account models through [List Models](https://platform.claude.com/docs/en/api/models/list), preferring live token limits. Catalog visibility grants no authority to spend. External OpenAI image, web and code tools require an independently configured OpenAI key. Exclude unconfigured tools from model offers, report availability and refusal reasons, and sanitize provider errors and credentials. Keep local GLBs out of both APIs. Serialize tool calls and results in provider-native order, retain opaque continuation blocks only for the active turn loop and keep host authorization in the existing gateway. Use synthetic transport tests for both providers.

### D-4.19-R — Retain the live assignment retry limit across runs

A second PARTIAL in wave five remained FAILED because the live loop only blocked exhausted work at the start of the next wave. The next independent request reset the in-memory counter and dispatched it again. Persist the existing live limit of two executor assignments per milestone on its RUNNING record, then record BLOCKED with the unsuccessful final verdict. Recover legacy counts from the Controller's numbered handoff paths. Do not return exhausted checklist generations to automatic planning on unrelated intake. A revised generation remains eligible. This does not change the kernel's independent review budget.

### D-4.21 — Ask the user before dispatching selected work

Conversation may use `ui.render_widget` for a question, approval or plan review in the user's language. Keep ordinary display widgets compatible. A structured question takes precedence over intake in the same round and suppresses the automatic intake reminder. Bind a server-issued ID and the named project's existing checklist generations or milestone revisions and target vectors. Reject unknown, terminal, stale or already dispatched targets. A card without targets is advisory.

Journal each request and one validated `CHAT_RESPOND` decision through the runtime. Render from that record after recovery. Keep answers as user data and never elevate host privileges, change a grant, create an obligation or count a reply as independent review. Accept up to twelve unique choices, sixteen targets and 4,000 characters of feedback per card. Every applicable condition must have an answer or approval before dispatch. Rejection and requested changes keep the pinned work on hold until a scoped revision. Do not replan around a hold. Preserve unrelated work, stop controls, attempt limits and ordinary dependencies. Resume only previously authorized work covered by the released conditions.

For untargeted positive answers, let Conversation continue the original request with the responses as evidence once all questions in that exchange have been answered positively. Do not send a rejection or revision comment through ordinary intake. The explicit `/desk-demo` command shows localized sample cards through the same journal and validation path. Demo cards have no work targets and never invoke a provider, even if a key is added later.

### D-4.19-G — Reuse an existing local GLB without disclosing its contents

The live Executor received only `LOCAL_MODEL_ASSET` for an existing meshopt GLB in the new miner project. Keep text reads denied for models, generated sidecars and their loader. On a granted Executor or Reviewer `workspace.read` of a local GLB, include the byte count, GLB 2 header status and a fixed allowlist of declared geometry extensions in the denial. Read the header and at most 256 KiB of JSON through ToolGateway. Omit extension data if the metadata is invalid or over budget. Keep names, URIs, arbitrary strings, parser errors, geometry and animation data local. Give static guidance for checking the artifact and reusing a compatible offline loader. The probe establishes neither successful decoding nor a new import grant.
