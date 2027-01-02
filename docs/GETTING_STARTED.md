# Getting Started

[한국어 (Korean)](ko/GETTING_STARTED.md) · [README](../README.md) · [Architecture](ARCHITECTURE.md)

## Prerequisites

- **Node.js:** v20 LTS (tested on `v20.20.2`, ABI `115` for `better-sqlite3`).
- **Package Manager:** `pnpm` (v10.x via `corepack pnpm`).
- **Git:** `git` >= 2.40 with worktree support.
- **Optional Tools:**
  - Native C/C++ build tools for `better-sqlite3` (`gcc`, `g++`, `make`, `python3`, or Visual Studio Build Tools on Windows).
  - `docker` / `nerdctl` or `bwrap` / `unshare` for Linux/container sandboxes.
  - `qemu-system-x86_64`, `qemu-system-riscv64`, `qemu-system-arm` for firmware/OS emulation.

## Install, Build, and Test

```bash
corepack pnpm install
corepack pnpm -r build
corepack pnpm --filter @agent-idea/desktop typecheck
corepack pnpm test
```

## Launch Desktop App

```bash
./apps/desktop/node_modules/.bin/electron ./apps/desktop --no-sandbox
```

## Use two providers in one project

1. Open Settings → General and enter each key in its own password field. Save each separately. Test connection requests the model list without submitting a conversation. A saved key alone does not confirm access.
2. In Models, select project scope for a project-specific setup. For example, keep OpenAI for Conversation and Reporter and select Claude Sonnet for Executor and Claude Opus for Reviewer. Select a model offered by the account. A session override takes priority over the role.
3. With both keys active, a project can send context to both providers. Check the role assignments before sharing project material. Removing a key prevents future calls using that key. Update affected explicit assignments before continuing.

The [Claude API catalog](https://platform.claude.com/docs/en/api/models/list) supplies account model IDs and token limits. Offline suggestions follow the [model comparison](https://platform.claude.com/docs/en/models/overview) and [model lifecycle](https://platform.claude.com/docs/en/about-claude/model-deprecations). The integration uses the [official TypeScript SDK](https://platform.claude.com/docs/en/api/sdks/typescript). OpenAI image generation, web search and code execution still require an OpenAI credential. Local GLB imports stay local.

## Use xAI with the other providers

Save the xAI key in its own field and check the account's model list. Choose Grok only for the roles that should receive that project's context. A session assignment overrides the role. Keep Conversation on Claude or OpenAI if you prefer and try Grok as a reviewer. Reviews call for specific evidence, impact and a remedy, with no personal commentary. Grok chat uses the [Responses API](https://docs.grok.com/developers/rest-api-reference/inference/responses) with storage disabled. The [account list](https://docs.grok.com/developers/rest-api-reference/inference/models) takes precedence over the offline [model list](https://docs.grok.com/developers/models).

In Features, grant only the media capabilities you intend to use. Each is **off by default** and can incur charges. An executor using another chat provider can call enabled media tools. This sends the prompt or spoken text to xAI. Ask for a new file under `assets/`. The host rejects overwrites.

| Grant | Example destination | Scope |
|---|---|---|
| [Image](https://docs.grok.com/developers/model-capabilities/images/generation) | `assets/arena.jpg` | One JPEG from a text prompt, Grok Imagine Image 2.0 |
| [Voice](https://docs.grok.com/developers/model-capabilities/audio/text-to-speech) | `assets/intro.mp3` | Speech synthesis with automatic language selection, Eve by default |
| [Video](https://docs.grok.com/developers/model-capabilities/video/generation) | `assets/scene.mp4` | Text to video, Grok Imagine Video 1.5 Lite, five seconds by default |

Video submission is asynchronous. A local timeout or cancellation may leave a billable job running remotely. Check the provider before requesting another attempt. No microphone input, transcription or realtime voice conversation is enabled.

## Give the project reference material

Open **Project settings → General** and add a short alias such as `rules`. Select a separate folder in the native dialog. Conversation, Coordinator, Executor, Reviewer and Reporter can use `reference.read` with that alias and a relative path. Use `.` for a listing. Follow `nextOffset` for more text or names. Each text page is at most 8 KiB and each file is limited to 1 MiB. Hidden folders, links, private names, credentials matching known patterns and binary assets are excluded. Select only material you may send to the project's configured providers. A disconnect blocks new reads, including pending requests. Previous excerpts remain in the conversation. Reconnect after a backend restart. This grant does not mount anything for shell commands.

## Apply or review conventions

Place optional UTF-8 files at the managed workspace root. The shared `AGENT.md` precedes the matching role file. Example names follow.

| Role | File | Role | File |
|---|---|---|---|
| Conversation | `AGENT.CNV.md` | Coordinator | `AGENT.CRD.md` |
| Executor | `AGENT.EXE.md` | Reviewer | `AGENT.REV.md` |
| Reporter | `AGENT.RPT.md` | Inspector | `AGENT.INS.md` |
| Explorer | `AGENT.EXP.md` | All participating roles | `AGENT.md` |

Keep each file within 4,096 bytes. Never include secrets. Missing, empty, oversized and unsafe files are omitted. The developer guide `AGENTS.md` is separate. These conventions cannot authorize actions. For example, put a language preference in the shared file and a verification checklist in the Reviewer file.

Project settings shows the detected files and local advice. Creation, edits and deletion invalidate old advice. The app watches loaded projects, compares saved hashes on reopening and rechecks before model turns. Affected work sessions compact locally after completing a tool batch. See the compact and change events in the session log. Active work continues with the new context and existing holds remain in place. Inspector starts fresh and stale Explorer results expire.

Optional model review sends available guidance as untrusted data to the **app Reviewer model**. It uses the app report language, has no tools or project memory and cannot change files or give a product verdict. Confirm the destination and cost before each request. One call reserves the project's WORK tokens, with a 1,400-token output ceiling. The local check remains available without a model.

## Record a project preference

Open **Memory → Norms & Preferences**. Pick a norm or preference and save one line of up to 280 characters. For example, “Give distances in metres.” Relevant notes can reach eligible models as advice. Keep credentials out of notes. The app never converts a note into a requirement or a review decision. You can remove a note even when the project is stopped. The tab also checks up to 50 norms and preferences beyond the latest 200 entries.

**Cognitive Signals** shows up to 12 active reminders for at most 60 seconds each. Expand the activity history for the last 50 selections without their text. A first provider response without an error confirms delivery. A successful action can explicitly cite a reminder. The action name tells you where the model reported using it. Its influence on the answer remains unknown. Reopening the project does not call a model.

Each role searches for reminders relevant to its current task. For example, after an Executor sees a reminder to check units, it can still receive another procedural reminder about missing input. The first reminder regains its full weight after six completed primary turns. Searching explicitly with `memory.recall` remains available during that interval. A model can cite a reminder when it changes a concrete action. A Reviewer still needs to check the current evidence independently.

## Ask Explorer or check a game's UI

In Explorer select a trigger, focus and model. Supply the question and evidence. Quick uses one model request with a 60-second limit and up to 2,048 output tokens. Move a useful proposal to a Conversation draft and review it before sending. Explorer has no access to reference folders.

For a game, ask for `skill.game-ui` and `methodology.game-ui`. Both ship in the normal catalogs. The linked [examples](../fixtures/methodologies/game-ui/examples/board-and-duel.md) and [test matrix](../fixtures/methodologies/game-ui/files/hud-checks.json) cover playfield occlusion, readable labels, controls and retry.

For automatic consultation, choose a model in **Explorer → Coordinator consultations** and select **Allow automatic calls**. The Coordinator and the automatic check for repeated unresolved work share one consultation per pipeline. The chosen model can receive a question, evidence and applicable project guidance. Extra charges may apply. Permission starts off, applies to this project only and ends when revoked or the backend restarts. See [Explorer](EXPLORER.md).

## Use the new built-in skills and methods

Request `skill.<name>` for a short procedure and `methodology.<name>` for decisions and worked cases. Select only the relevant pair. Each method links examples and `files/verification.json`. Expected values are exercises. Record actual observations separately. Reading these resources grants no execution, export or paid generation permission.

For example, ask “Read `skill.state-machines` and `methodology.state-machines`. Trace a restart and show where callbacks from the previous round are rejected.”

Try “Leave the game loop to luck. On the last face, discard every candidate and replace the finish line with a change to the board.” Enable `skill.dice`. Conversation, Coordinator and Executor can roll anytime. Their system instructions suggest trying luck when progress stalls. `methodology.dice` is optional. Use a new `drawId` for each deliberate reroll. Reusing an ID with the same decision and table recovers the face within the invocation, even after compaction. There is no per-role dice quota. Carry that result into later work in the plan or handoff. No roll changes execution permissions.

| Name | Use | Resources |
| --- | --- | --- |
| `dice` | Commit a table, draw a face locally and test the chosen branch | [Skill](../fixtures/skills/dice/SKILL.md) · [Method](../fixtures/methodologies/dice/METHODOLOGY.md) |
| `wsl-windows` | Hand off a Windows checkout to Linux tests or check a Windows build from WSL | [Skill](../fixtures/skills/wsl-windows/SKILL.md) · [Method](../fixtures/methodologies/wsl-windows/METHODOLOGY.md) |
| `research-synthesis` | Connect claims to sources and record corrections in a [research log](../fixtures/methodologies/research-synthesis/examples/research-log.md) | [Skill](../fixtures/skills/research-synthesis/SKILL.md) · [Method](../fixtures/methodologies/research-synthesis/METHODOLOGY.md) |
| `related-concepts` | Trace related factors, test analogies and reject misleading similarities | [Skill](../fixtures/skills/related-concepts/SKILL.md) · [Method](../fixtures/methodologies/related-concepts/METHODOLOGY.md) |
| `scientific-reasoning` | Compare competing predictions and define a stopping rule | [Skill](../fixtures/skills/scientific-reasoning/SKILL.md) · [Method](../fixtures/methodologies/scientific-reasoning/METHODOLOGY.md) |
| `inductive-reasoning` | Distinguish induction, deduction, abduction and analogy | [Skill](../fixtures/skills/inductive-reasoning/SKILL.md) · [Method](../fixtures/methodologies/inductive-reasoning/METHODOLOGY.md) |
| `software-engineering-reasoning` | Compare a fix, refactor and migration against one contract | [Skill](../fixtures/skills/software-engineering-reasoning/SKILL.md) · [Method](../fixtures/methodologies/software-engineering-reasoning/METHODOLOGY.md) |
| `algorithmic-thinking` | Check correctness, order independence, termination and cost | [Skill](../fixtures/skills/algorithmic-thinking/SKILL.md) · [Method](../fixtures/methodologies/algorithmic-thinking/METHODOLOGY.md) |
| `state-machines` | Trace flat FSM and hierarchical HFSM transitions, cancellation and stale events | [Skill](../fixtures/skills/state-machines/SKILL.md) · [Method](../fixtures/methodologies/state-machines/METHODOLOGY.md) |
| `chemistry` | Audit units and composition of benign published data | [Skill](../fixtures/skills/chemistry/SKILL.md) · [Method](../fixtures/methodologies/chemistry/METHODOLOGY.md) |
| `simulation-modeling` | Define the observable, refine the step and try a no-event control | [Skill](../fixtures/skills/simulation-modeling/SKILL.md) · [Method](../fixtures/methodologies/simulation-modeling/METHODOLOGY.md) |
| `scientific-visualization` | Show the result in the requested view and compare subject geometry with the labels hidden | [Skill](../fixtures/skills/scientific-visualization/SKILL.md) · [Method](../fixtures/methodologies/scientific-visualization/METHODOLOGY.md) |
| `physics` | Check numerical error against reference motion and contact | [Skill](../fixtures/skills/physics/SKILL.md) · [Method](../fixtures/methodologies/physics/METHODOLOGY.md) |
| `biology` | Interpret existing ecological records and missing observations | [Skill](../fixtures/skills/biology/SKILL.md) · [Method](../fixtures/methodologies/biology/METHODOLOGY.md) |
| `music` | Plan original cues, loop boundaries and transitions | [Skill](../fixtures/skills/music/SKILL.md) · [Method](../fixtures/methodologies/music/METHODOLOGY.md) |
| `sound-effects` | Check event identity, voice limits, spatial cues and playback | [Skill](../fixtures/skills/sound-effects/SKILL.md) · [Method](../fixtures/methodologies/sound-effects/METHODOLOGY.md) |
| `character-modeling` | Separate shape, pose, facial motion, surface registration and garment checks | [Skill](../fixtures/skills/character-modeling/SKILL.md) · [Method](../fixtures/methodologies/character-modeling/METHODOLOGY.md) |
| `illustration` | Check perspective, visual hierarchy, gaze and delivery crops | [Skill](../fixtures/skills/illustration/SKILL.md) · [Method](../fixtures/methodologies/illustration/METHODOLOGY.md) |
| `concept-design` | Compare variants and turn one into a production brief | [Skill](../fixtures/skills/concept-design/SKILL.md) · [Method](../fixtures/methodologies/concept-design/METHODOLOGY.md) |
| `world-engine` | Verify editable districts, streaming and actual traversal | [Skill](../fixtures/skills/world-engine/SKILL.md) · [Method](../fixtures/methodologies/world-engine/METHODOLOGY.md) |

Biochemistry coverage stops at basic concepts and interpretation of published data. The music and effects exercises require no recordings. Listening, interactive play and device performance require their own evidence.

## Run an investigation

Ask for a research report in the conversation. Specify the question, audience and evidence limits. For a new investigation, the backend records `INVESTIGATE`. Check that the plan assigns the report and any supporting files to distinct owners. Research permits new Markdown or HTML files in the assigned scope. A check of existing work stays read-only. Revising a software request retains its implementation obligations.

In the Inspector, expand a checklist to see its active specification path, written generation and shortened SHA-256 when available. An intake document can exist before a specification has been confirmed. A later implementation should put instructions in a new guide if its preferred filename belongs to a research assignment.

For mixed HTML and Godot projects, choose the HTML report for preview and the intended `project.godot` for verification. Select a project explicitly if several are present. `WARN` with `NOT_RUN` means the verifier has no native execution result. Record the actual renderer, scene and interaction separately. A report marked as a draft has no accepted submission.

For a literature review, confirm that hosted search is available to the assigned sessions and that the plan allows it. A restricted local sandbox and a hosted search grant are separate controls. If a source is inaccessible, record the access limit and narrow the claim. A link check only establishes whether the reference resolves.

Ask the author to use `research-synthesis` with a [research log](../fixtures/methodologies/research-synthesis/examples/research-log.md). Ask a reviewer to check a consequential claim independently and to record any disagreement. With `related-concepts`, compare a neighboring case, a distant analogy and one similar outcome with a different cause. Keep the comparison if it changes a prediction or the next test. Give publication drafts a place in the plan even when source access remains uncertain.

After a hosted search, cite the publication and record the returned `receiptId` and the reference's position in `sources` starting at one. The tool event records the ID and SHA-256 of each exact URL (UTF-8, no appended newline). Compare the corresponding digest when checking which address was returned. A result with no corresponding URL has no position. The reviewer receives the last 24 successful research searches in the current wave, with reference counts. Earlier receipts may be outside this window.

Read the [pilot journal](BLACK_HOLE.md) for an example. Inspector shows session token counters separately from the WORK ledger. Cached input is part of input. Reconcile charges with the provider before comparing costs.

## Wait for a decision

Ask Conversation to present a question, approval or plan review and identify the checklist items or milestones that must wait. The answer applies only to the current targets. Other work can continue. Approval does not grant host access. A rejection or revision request keeps the affected work on hold. In deterministic mode, send `/desk-demo` to inspect the cards without a model call.

## Live OpenAI API Tests (Manual Opt-In)

```bash
OPENAI_API_KEY=sk-... corepack pnpm test:live
```

Without `OPENAI_API_KEY`, all automated tests run deterministically using `ScriptedTestProvider` and local mock fixtures.
