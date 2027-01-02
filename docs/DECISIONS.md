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

### D-4.39 — Distinguish local networking from hosted tools

The first research plan specified offline work despite project-level search and calculation grants. This may be a legitimate plan choice. Disambiguate sandbox networking from per-session hosted tools, retain user exclusions and gate calls on the current grant. Keep optional tools optional. Test both enabled and withheld tools without provider calls and leave the first trial unchanged.

### D-4.74 — Suppress individual reminders and recover relevant alternatives

The fourth audit delivered one reminder across four Reporter requests and recorded no citation. The old cooldown keyed every item of a kind together. Key the existing six-turn curve by project, logical agent and memory identity. Only an acknowledged delivery starts the cooldown. Changing a cue label must never unlock the same item. Keep the snapshot bounded and content-free. Restore only eligible item keys. Old category-only counters cannot identify a specific delivery and must not suppress an entire class after upgrade.

Build the automatic query from the current request, the active checklists and their linked requests, or the assigned milestone and its targets. Exclude generated tool instructions and other assignments' conversation history. Match distinct words and common Korean particle variants. Rank more specific matches within the caller's visible records. After compaction, search earlier records with the same task and the pending work before committing the new lessons. The handoff already carries the current summary. Keep explicit lookup independent of automatic ranking and cooldown.

An offline check found old assignment permissions and pending-review receipts crowding out lessons. Keep generated status receipts, past verdict headers and recognizable one-off scope instructions available to explicit search only. Ask the compactor to retain reusable lessons with conditions for applying them. This heuristic supplements existing authority checks. It cannot classify all historical instructions.

Rank eligible memories by the current task, preserving relevant earlier experience across roles only where permitted. Look past suppressed candidates before limiting results. Keep the existing activation gates, at most three reminders, 60-second lifetime and live source revalidation. Keep reminders in untrusted input and out of durable model histories. Give each role concrete guidance for applying a relevant reminder to its task and citing it on a successful action. Do not require citations, reward citation frequency or count delivery as proof of use. Test with synthetic turns and offline replay, without sending research data to a provider.

### D-4.73-R — Recover an unanswered intake

The fourth live audit committed a NEW investigation before a provider error interrupted the Conversation acknowledgment. On exact resubmission of the last unanswered text, resume a single matching, unplanned first generation through normal scoped planning. Require an idle configured project and an unfenced, unheld request with no attachments or reply references. Never replay intake or a dice roll for this recovery. Reject ambiguous or stale targets. Keep action receipts on a failed post-commit turn. Recovery requires an explicit send and never starts on project open.

Keep up to twelve recent Conversation draws on their originating user message as untrusted advisory data. Scope delivery to checklists referencing that exact message. A draw contains the name, optional draw ID, table, face and choice. Preserve no random sample or digest. Do not reconstruct an absent receipt from a later model's claim.

The corrective Executor tried to choose among `reference at x=1`, `reference at x=1.25` and `reference at x=0.8`. The identifier filter rejected these display labels. Give faces a separate rule accepting numerical notation while retaining identifier, size, secret and control-character checks. A rejected table consumes no draw.

### D-4.73 — Suggest luck when a role is stuck

Compose the local dice tool and its conditional system instruction together before hashing the stable prefix. For eligible roles require the enabled skill alone. The accompanying method is optional reading. Allow spontaneous rolls at any point and especially recommend luck when stuck. Supersede the twelve-decision limit in D-4.72. An optional draw ID distinguishes intentional new rolls from retries within a role invocation. Keep all results addressable and include the twelve most recent in the compacted prompt. Preserve scope, factual checks and independent verdicts. Keep the existing dispatch-time grant checks. Use a single approved live re-audit to observe automatic consultation, advisory delivery and accepted citations, and a draw for the order of independent checks. Preserve every previous submission.

### D-4.72 — Dice for open decisions

Bundle `skill.dice` and `methodology.dice` under the Korean nickname 운빨. Let Conversation, Coordinator and Executor commit a labeled table and use a local draw in RESTRICTED mode. Include a face that breaks a self-imposed assumption or leaves the shortlist. In a fully delegated creative choice the result stands, including an unwelcome one. A draw cannot extend a grant, make an observation true or stand in for user consent or an independent verdict. Preserve a blocked choice and request the actual decision through Conversation.

Keep up to twelve decisions of two to twenty faces per role invocation. Reuse the original face for the same decision and reject changed tables. Preserve results across compaction. Carry a decision to another invocation in the plan or handoff. No model-generated dice, shell access, remote service or persistent global random state.

Use one 32-byte sample from Node crypto per fresh draw. Compute MD5 and SHA-256 independently over those raw bytes. Add the repeated 16-byte digest elementwise without truncating and take the outer product with the SHA-256 bytes as columns. Store the 32 × 32 products as unsigned 32-bit little-endian cells in row order. Read adjacent pairs as 512 unsigned little-endian 64-bit integers and floor their arithmetic mean using BigInt. The one-based face equals one plus the mean modulo the table size. These conventions preserve each product and allow replay against fixed vectors. The distribution is specific to this creative exercise. Do not promise exact uniformity or reuse the transformation for security. Fail the draw if a digest is unavailable. Keep raw inputs and digests out of receipts.

### D-4.71 — Follow-up to the third audit

Use the existing revocable, project-scoped Quick Explorer grant and single consultation allowance. When there is strong evidence of repeated failure on the same work, let planning initiate one bounded consultation automatically. Keep weaker signals advisory and avoid matching unrelated old failures. Share the same eligibility, stale-result, cancellation, privacy and budget checks as the existing route. Finish planning after acceptance of a covering plan. Preserve unrelated work and leave manual exploration available.

Separate selection, actual provider input and explicit model citation of a memory. A citation is a model's declaration, never proof of causation or permission. Check the source, role, invocation, expiry and revision at dispatch and at citation. Keep advisory material out of the binding context and durable summaries. Expose a bounded history of outcomes after the 60-second content window without retaining memory text in telemetry. Respect protected roles and evidence boundaries. A suppressed candidate must not count as a delivery. Exercise the full path with isolated deterministic providers.

Treat the first non-error provider event as the delivery acknowledgment. Count a citation only when an accepted action names current, opaque references via optional `memoryCitations`. Strip them before dispatch. Apply cooldown to delivered reminders. Keep at most 50 activity entries with the accepted action name, without the content. Retain up to eight calculation receipts even when excerpts are omitted. Reserve the final Claude round for submission when the role requires it. Correct present-tense claims about running EXEC work only with a known zero running count. Leave the original results intact.

### D-4.68 — Preserve useful evidence through review and delivery

Keep D-4.67 limits and access checks. A mixed search response can supply a short, safe, standalone prose excerpt even when a different passage is unsuitable. Discard unsafe material, uncertain boundaries and echoed queries. Keep links tied to receipts. Where an authorized handoff explicitly selects a reader URL and position in prose, scope that link to the stated search. Do not guess between conflicting claims.

For a single review, preserve a bounded account of already returned material and give targeted reread guidance after compaction. Avoid replaying identical large results. A deliberate refresh must still be possible through the gateway. Changed results, failed grants and new waves must never reuse stale contents. Keep the Reviewer's evidence separate from the author's.

Track the Reporter's successful reads in the current turn across compaction. Distinguish retrieval from verification. Reconcile the accepted text, actual document write and linked fallback at delivery. A controller-created copy must be identifiable and must not claim that it was saved by the model. Preserve the verdict, target generations, cancellation and existing tool budgets. Test with bounded fixtures and offline replays. Keep prior trial records unchanged.

Only the Reviewer may request a one-based start line (up to 40 lines and 4,096 UTF-16 units) or refresh the full text. Keep fingerprints of 24 recent reads per invocation. For an unchanged full read of at least 4 KiB a digest and line count may replace the duplicate model payload. Evaluate citations against authorized results before reducing the payload. Count successful Reporter reads by type and track repeat reads with up to 24 recent fingerprints, without storing their paths or bodies.

### D-4.69 — Coordinator consultation with Quick Explorer

Let the user opt into Coordinator consultation for an open project with an explicit Explorer model. Keep the permission off by default, in memory only, and revocable. Offer a planning Coordinator one optional Quick consultation per pipeline. Let it choose among all five triggers, state the question, focus and supporting evidence, and decide how to use the result. The user need not draft a separate prompt. Validate project, model, role, active work, stop state and budget through the existing advisory route. No automatic retries or changes to plans, grants or verdicts by Explorer. Keep suggestions untrusted, record the outcome without logging the brief, and continue ordinary planning on unavailability. Test with scripted providers only.

### D-4.70 — Explicit project preferences and observable recall

Give the user a direct project-scoped way to record and remove a norm or preference from the Memory pane. Limit each entry to 280 characters and require real user input. Keep these entries advisory and separate from binding requirements. Never infer preferences from praise or backfill categories with examples. Preserve the existing role filters and provenance. Show a bounded recent slice for norms even when 200 newer entries exist.

Keep up to twelve real recent recall signals across restart by referring to source IDs and revisions. Reconstruct only valid unexpired signals and never replay an entry solely to populate the UI. Preserve the existing rubric. Expire the display at the earlier of the source expiry and 60 seconds. Keep up to 64 hashed cooldown families per role for six completed turns. Show up to 50 norms and preferences with active entries first. Explain empty and partial views, and keep the records isolated by project.

### D-4.67 — Keep the observations behind an audit

Restore bounded, redacted observations from successful authorized calls across automatic compaction. Keep short excerpts as untrusted data for the caller only and keep counts distinct from evidence of use. Scope records to the active work and discard them on exit. Do not persist raw results, private paths or credentials in memory, logs or snapshots. Repeated file reads may refresh an observation. Never bypass a fresh gateway check or assert that retrieved material was understood.

Anchor reporting to observed saves, the current task and its latest independent review. Rebuild this context after compaction and keep the accepted submission authoritative through delivery. Surface conflicts and missing observations without inventing successful work. A valid verdict closes the review tool phase. Preserve cancellation, review downgrades and existing budgets. Match exact search URL hashes across authorized reads within one review, including Korean Markdown boundaries. Keep URL matches separate from claim verification. Use deterministic regressions and leave the recorded live audit untouched.

Keep up to eight search and eight calculation observations with excerpts of 320 characters each, four eligible URLs per search and 24 recent project reads. Limit each URL or relative read path to 192 characters and the observation JSON to 16 KiB. A change of Executor session or model discards the excerpts. Keep a reporting turn's latest save with a 1,200-character excerpt, the last two current review reads and the verdict summary with 800 characters each, and runtime references up to 240 characters. Reject explicit English or Korean denials of an observed report save and a submitted PASS contrary to the current review. Arbitrary factual claims still require review.

For citation checks inspect up to 256 Ki UTF-16 units and 24 IDs per read. Keep up to 24 recent report reads, 256 candidate links and 24 matches in one review. Only the current wave's authored handoffs can supply identifiers across documents.

Keep the Reviewer's own retrieval observations within that turn, separate from the author's counts. During active work use up to twelve recent tool names and outcomes from the controller to summarize progress. Never infer a successful operation from generated prose. Preserve the reason for rejecting a report until the next submission. Skip a redundant final rewrite when an accepted report would require immediate compaction. Recheck current target generations before accepting an overall PASS.

When a handoff lists a search ID and numbered URLs under a search heading, match the declared address and one-based position against that receipt only. A receipt listed in unrelated activity cannot override that declaration. Keep at most twelve positions for each of 24 IDs. For hosted tool errors keep the HTTP status and a recognized error category only. Never repeat a provider's free-form diagnostic or automatically retry uncertain calls.

### D-4.66 — Apply the audit findings in Agent Idea

Protect authored research when a later implementation creates guides. Existing study documents must survive both whole-file writes and structured edits outside their authorized scope. Keep revisions of a current research assignment subject to ownership and content checks. Do not infer permission from a filename or from model text. Keep ordinary source maintenance usable.

Keep a bounded account of successful research tool calls attached to the current assignment through compaction and corrective attempts. Distinguish retrieval, verification, failed attempts and missing evidence. Give authors and independent review the same checkable references without exposing raw results, credentials or private paths. Count a committed report once per reporting turn. A nonempty summary closes the tool phase only when accepted. Preserve a missing submission as an explicit draft. Pass the project Stop signal into both automatic compaction paths and hosted web or code calls. Independent manual compaction keeps its own lifetime. Give a cancelled role stream two seconds to return its terminal usage or error. Release the consumer if it remains unresponsive and ignore any later data. Discard late replies and keep prior accounting. A local cancellation cannot certify cancellation or billing at the provider. Keep the current specification reference separate from its conventional path and associate it with its generation.

In a mixed project, keep a Godot entry point separate from a browser report. Retain source evidence and disclose unavailable native execution. An HTML load, a self-consistency check or a headless script cannot establish visual acceptance. Require independent comparisons at a declared physical coordinate. Preserve all recorded verdicts, example bytes and snapshots. Use offline tests and an independent launch of the archived sample. No additional provider run is part of these fixes.

Record the active specification digest and generation on a Coordinator write with a known checklist ID. At dispatch distinguish a matching file from an earlier generation, an unconfirmed binding, changed bytes or an unavailable observation. Resolve exact checklist IDs to the active reference and allow the short name of an enabled methodology only if the prefixed ID is enabled. Compare up to 16 exclusively created research files per wave against the latest authorized write. Bound each independent digest read to 512 KiB plus a one-byte overflow check. A missing observation confers no approval.

### D-4.65 — Preserve research evidence and match physical samples

The retrospective exposed two errors that can survive a successful run. A later guide replaced a research note. A shared timeline control compared different radii across configurations. Teach the research and simulation packages to check path ownership and record what stays fixed. Teach reviewers to distinguish shared-helper consistency from independent validation. These are authoring instructions with a worked example and an external window test. They add no write permission and impose no new runtime barrier.

### D-4.64 — Check coverage when planning after recovery

A runnable prior assignment can hide a revised, unrelated item. Keep the existing single bounded Coordinator follow-up, but scope it to eligible checklist generations left without a current plan. Recognize valid downstream work waiting on dependencies. Leave protected targets, exhausted attempts, decisions, stops, ownership and existing review bounds intact. An uncovered request must remain visible as such. Test the case with an unrelated runnable assignment and a valid dependency chain offline. The live observations predate this change.

### D-4.63 — Display the research comparisons in the same runtime

For the literature and native follow-ups, compare the neutral radial solutions at a common horizon radius. Test the table with a derivative of the metric function and an independent clock quadrature. A projection onto three visible axes cannot represent all transverse directions. Attribute every extra state to a model or an explicitly hypothetical branch. Keep an absence of illumination separate from a black hole's optical shadow. Require a classical endpoint and a visible gap in a speculative transition. Treat a local exchange between falling objects separately from escape. Preserve modes 1–4, including the fictional internal layers and their tested bindings.

### D-4.62 — Change one role, inspect the work record and commission a review

Starting with the literature follow-up, change the study project's Coordinator to Claude Opus 5.6. Check the resolved project setting, live session and usage deltas. Preserve the existing Conversation, Reviewer and Reporter selections and allow the Coordinator to select eligible Executors. Compare dimensions 4–11 as spacetime dimensions. Record the applicable geometry and what is held fixed in any numerical comparison. Commission one subsequent review covering all deliverables, routing and possible improvements. To distinguish substantive changes from status changes, compare the checklist generation, scope and file digest, and the milestone target, revision, title, criteria, dependency and attempt metadata. Preserve superseded and blocked records. A single sequential run with changing tasks cannot rank providers.

### D-4.61 — Compare two interior layers at a fixed instant

Use a simplified human-like arrangement as a hypothetical mapping onto the figure. Compare the visible exterior with organs and bones and then with bones alone. Record their links to motion, local support and loss of support. Check that switching layers preserves the simulated state, including after rewind. Compare logical geometry passed to the renderer on every backend. Check actual MultiMesh transforms only with the intended rendering driver. On the Windows machine a headless read of 154 instance origins returned all zeros while the Vulkan read exactly matched their assigned positions. A passing numerical test cannot stand in for inspecting the rendered result.

### D-4.60 — Test the limits of inference in the falling frame

Ask the same team to compare material responses before choosing an intermediate shape. A broken mesh edge tells us about the solver. Inferring a round droplet requires a second argument about time and material properties. Repeat the original framing test unchanged and inspect intermediate and late images. Keep local light reception, a hypothetical differential acceleration sense and an observer's reconstruction separate. For each new sense, ask for an existing analogue, geometry, response time, range, confounders and a pair of scenarios it cannot distinguish. Treat survival, access to a structure, a route out and preservation of identity as independent questions. Require sources for proposed transitions and label missing dynamics. Record the operator's calculations separately from the research team's search results.

### D-4.59 — Treat a rotating plunge as a distinct experiment

The owner rejected a front-facing figure, flat inset and two persistent ovals as the main result. Ask the same team for a new default sequence showing a three-dimensional plunge, off-axis deformation, successive losses of connectivity and a moving stream of remnants. Compare with the preserved radial model. For an illustrative marginally bound timelike plunge, set the dimensionless specific angular momentum to 1.92 and compare proper time and accumulated azimuth independently of the body's orientation. The mass of the central object alone does not prescribe spin, material properties or a terminal state. Keep additional material assumptions visible in the record. Require a replay with a partial failure and dispersed material, a no-break control, and a comparison of hypotheses at fixed geometry. Use only the agent's delivered code for the example.

### D-4.58 — Test the observable and the drawing independently

Ship two independent read-only pairs, `simulation-modeling` and `scientific-visualization`, using normal catalog grants and linked synthetic examples. The first defines an observable, solves for it with declared boundaries and measures numerical error. The second binds the same sample to geometry and tests the visible result without relying on captions. Use both for rendered simulations. Keep reference values, solver observations, output pixels and audience comprehension distinct. A changed label or a moving camera alone cannot demonstrate that the modeled object changed. Reuse physics and renderer guidance without adding an execution permission. Revise the Coordinator, Executor and Reviewer contracts independently so that planning retains both deliverables, implementation binds samples to the actual scene and review requires evidence of both. Select packages only from enabled capabilities.

### D-4.57 — Use a spatial reference for the illustrative lens

Audit the current shader independently. Assume a nonrotating vacuum, a static sky at infinity and radial fall from rest at infinity. Trace rays backwards in the falling observer's local frame, using spherical symmetry and dimensionless radius. Compare the computed shadow boundary with the analytic critical impact parameter and check the angular map away from the critical curve at two step sizes. Include samples on both sides of the horizon and the photon sphere. Separate one camera's past sky from the hypothetical tracking camera, the remote receiver, surface emission and the fate of the body. Do not present a schematic ring, a successful build or an internal review as physical validation.

### D-4.56 — Check the scale that actually drives a rendered change

The owner requested computed particles on the figure and an atomic-scale comparison. Use a bounded material network and a separate local two-body experiment. Supply a hypothetical separation of 10⁻¹⁰ m, reduced mass of 10⁻²⁶ kg and stiffness of 100 N/m to the same team. Compare the instantaneous radial gradient with its transverse counterpart. Measure displacements directly because adding a displacement to the rest length can round to the rest length. Verify a nonzero response against an independent calculation and look at the actual image with the text excluded. The coupling between the macroscopic paths is illustrative. The atomic pair cannot establish damage, a path to death or an organism's actual internal structure.

### D-4.55 — Make the visual interpretation testable on the main screen

The owner found the prose in the inset insufficient. Request a default tracking view and a visible, reversible comparison in the same application. Keep direct reception and the falling camera separately accessible. The tracking view illustrates a local sequence. Its camera, enlarged gap and hypothetical loss or persistence of coordination must leave the underlying orbit, release and material sample unchanged. For acceptance, play from launch without opening the inset. Compare the rendered body and signals at matched samples under both assumptions, including a no-release control. Check resuming, seeking backwards, switching views and removing local-only signals on return to distant reception. Capture the actual rendered frames on Windows. Preserve any internal hold in the record even if independent rendering succeeds.

### D-4.54 — Distinguish mechanical and functional changes in the Luna follow-up

Send the owner's follow-up to the same supervised project. Keep the nine-request baseline, character, trajectories and material assumptions available for comparison. Outside the authored scene, compare the same physical sample under the stated alternatives for maintenance of function. Check an exterior signal, loss of that signal, release on each side of the horizon, a case with no release, and seeking backwards. Report what the model measures separately from the fictional conditions required for irreversible loss. A timestamp for a mechanical event is evidence only for that event.

### D-4.53 — Check scale-sensitive interpolation on the target engine

In the native example, a tiny input interval collapsed a smooth visual transition to a step while both endpoints looked correct. Include an interior measurement, a near-boundary sample and an independent dimensionless polynomial in the external test. Exercise the visible panel rectangles together. Add a short practice case to the physics method. Keep this check outside the generated example and leave physical coordinates unchanged.

### D-4.52 — Check Godot diagnostics and visible facing independently

A clean headless import returned zero despite a script parse error. A separate verification printed PASS despite a formatting error. Ask playtesters to preserve the candidate, inspect complete import and play logs including stderr, and report unresolved errors even when a success marker appears. Verify the actual windowed driver separately. Derive character facing from the instantiated model's visible geometry or rig and test a turn against a known target. A root axis alone cannot establish which way the character faces.

### D-4.51 — Check simulation and presentation independently

Extend the existing physics workflow with two lessons from the native study. A forward calculation and its inverse may share an error. Choose a second derivation or a numerical integral from the defining relation. For deformation and failure, require a visible distinction between simulated state, constitutive assumptions and display scale. A visual proxy must not add a force. Test repeatability and continuity at events with a counterexample that does not trigger them.

### D-4.50 — Test the native research example outside the managed project

Retain the candidate byte for byte. Run an external SceneTree script on a disposable copy, record the actual rendering driver, and keep frame captures outside the project. Feed independently integrated reception times into the inverse. Compare the 10-solar-mass material trajectory with an independent integration in log radius. Check the position and velocity on both sides of the inferred separation, replay after seeking, and verify the distant view never samples an interior signal. These checks concern self-consistency within stated assumptions. They cannot validate a biological failure model or the optical fidelity of a shader.

### D-4.49 — Explain exact indentation on a failed patch

An Executor twice failed to patch a tab-indented script. A diff marker consumes one character and the remaining indentation is significant. On a hunk mismatch, report tab and space counts for the first expected line from the supplied patch and explain how to re-read the file and encode a tab. Do not infer which line failed, search for whitespace-insensitive alternatives, disclose additional workspace text, retry automatically or change write behavior.

### D-4.48 — Import an assigned GLB into a child Godot project

A Godot project one folder below the workspace cannot import an asset placed outside its resource root. Keep the root assets path and offline loader behavior. Legacy calls that omit offline default to false only for root assets. For an explicit native import only (offline=false), allow one lowercase project folder containing a regular project.godot with config_version 4 or 5 and an application section. Bound the marker read to 256 KiB. Reject linked directories, linked files, traversal, missing grants and conflicting contents. Copy only the assigned immutable model through exclusive ToolGateway creation into the project's assets folder. Identical regular files remain unchanged. The marker is a routing check, never evidence of a successful engine import.

### D-4.47 — Interrupt active role streams on project Stop

An observed project Stop fenced work while the backend kept waiting for a model stream. Register a fresh cancellation signal per live role turn and pass it to both ordinary rounds and the final no-tools reply. Once the runtime raises the project-wide fence, signal only that project's active turns and continue awaiting the existing durable acknowledgement. A scoped Stop does not trigger this fan-out. Preserve observed usage, errors and completed tool receipts. Discard late replies and tool calls even after Resume, which permits fresh turns only. This mechanism covers role streams and does not cancel independent compaction or tool services.

### D-4.46 — Match cited references after an assignment ends

A read-only audit reproduced browser behavior but could not reconstruct source order from previously cited identifiers. For a successful Reviewer workspace read of a Markdown or HTML report, check only the identifiers and public HTTP(S) URLs already visible in the report against successful hosted search events from the same project, including archived sessions. Keep the file result unchanged. After the tool batch supply a bounded controller-generated match with receipt ID, URL position and document location. No source list, prior query, answer, private path or unmatched digest goes into the prompt. Do not fetch URLs. Missing evidence stays unverified. Exact-address matching cannot attest to the paper's contents, prove a claim or decide a review.

### D-4.45 — Check narrative bounds against controls

The research review found a wrong small-separation estimate in prose while the table reproduced both presets. Teach authors and reviewers to choose the joint input that stresses the approximation and compare the computed bound against prose, plots and table output. Keep the independent case check outside the generated example. Treat these instructions as a post-trial change.

### D-4.44 — Stop redundant research summaries after an acknowledged handoff

A restricted research Executor can finish its HANDOFF and checkpoint, then lose the assignment to a stream timeout on a redundant follow-up. Before requesting another tool round, stop at the accepted checkpoint only when the current attempt wrote the exact HANDOFF, the completed batch succeeded, the checkpoint is last, the saved document still matches, and the assignment and its fences are current. Allow the write and checkpoint in consecutive rounds. Invalidate this shortcut on intervening tools or newly supplied user feedback. Keep the ordinary failure path for missing evidence, rejected calls and earlier timeouts. Preserve the reviewer's independent verdict, reporting, budgets and original trial record. A controller receipt establishes only readiness for review.

### D-4.43 — Identify returned references without treating retrieval as proof

A hosted search summary with only a count cannot be matched to a claim. On each successful search issue a fresh receipt identifier, the presence of an answer and an ordered, bounded set of URL fingerprints for the filtered references actually returned. Bind those observations to the calling session through the existing tool event. Omit the query from new search event arguments. Do not add the answer, raw URLs or credentials to the event. The active caller still sees its requested search output. Do not backfill old searches. Use the identifier and the one-based reference position in the research log alongside the actual citation, access level and independent check. Identical URL fingerprints mean identical returned addresses only. They do not prove a document was opened, support a conclusion, or identify independent evidence. Preserve the same gates, deadlines and review authority. Aim to deliver a bounded synthesis even when supporting research has open questions.

### D-4.42 — Examine related factors and analogous mechanisms

Offer a small related-concepts workflow for local dependencies, similar-looking explanations and structural transfer. Require a changed prediction or decision, a counterexample and a stopping point for useful branches. Supply a short research log that links claim, evidence actually inspected, objection, revision and unresolved scope. Preserve user control of Explorer and independent review. Do not spawn new sessions automatically or copy raw queries, private reasoning or project content into memory.

### D-4.41 — Disclose the scope of token counts

The pilot's session counters rose while the Inspector's WORK ledger stayed at zero. Explicitly label that ledger and show the independently available per-session input, cached input and output totals. Count cached input as a subset. Avoid summing different scopes or claiming an invoice, remaining spend or complete accounting. Preserve allocator limits. Track full settlement of ordinary live turns separately before a controlled cost comparison.

### D-4.40 — Authoring and auditing research

The research team read the physics, scientific reasoning and web research material. The physics example addresses motion and the search guide concentrates on software documentation. Add a focused research synthesis workflow with a worked example, a claim-level evidence record and a practice check. Update relevant existing guidance without assuming any one research topic, forcing positive findings or approving tools. Keep this revision outside the first trial.

### D-4.37 — Carry research intent through assignment

Retain explicit INVESTIGATE intent from intake into the active assignment and reminders. Support synthesis, examination of sources and a reader-facing result through existing grants. Preserve review-only behavior, source-edit checks for implementation, generation fences and original requests. Do not require a simulation or a positive finding. Test fresh assignments, mixed work and legacy records separately.

### D-4.38 — Scope document verification to available evidence

A default static check on a document workspace without eligible files must disclose missing evidence. Check local HTML anchors including cross-file links where the document can be inspected safely, and preserve checks for missing Markdown references and assets. Limit HTML anchor inspection to 1 MiB per document, 32 documents including the entry and 2,048 distinct literal entry links. Report incomplete coverage when these bounds interfere. Keep static validation separate from scientific review, dynamic browser behavior and final acceptance.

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
