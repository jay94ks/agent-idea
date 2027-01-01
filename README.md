# Agent Idea — Collaborative Agent Runtime

[한국어 (Korean)](docs/ko/README.md) · [Getting Started](docs/GETTING_STARTED.md) · [Architecture](docs/ARCHITECTURE.md) · [Security & Sandboxing](docs/SECURITY.md) · [Milestones](MILESTONES.md) · [Implementation Status](docs/IMPLEMENTATION_STATUS.md)

**Agent Idea** is a local-first desktop and headless runtime for coordinating coding agents. Instead of locking work into a single linear chat, it separates intake, planning, execution, review, and reporting into specialized roles backed by isolated project workspaces, SQLite durability, and OS-level sandboxes.

> **Design Specifications:** [RUNTIME.md](RUNTIME.md) · [ROLE_PROMPTS.md](ROLE_PROMPTS.md) · [ADAPTIVE_MEMORY.md](ADAPTIVE_MEMORY.md) · [IMPLEMENTATION.md](IMPLEMENTATION.md)

---

## How Agent Idea was developed

The project creator describes four stages of development.

| Stage | Contribution |
|---|---|
| Original concept | The creator brought the initial idea to **ChatGPT** and refined it through conversation. |
| Adversarial review | **Google Gemini Neon** challenged the implementation plan and its assumptions. |
| Initial implementation | **Google Antigravity** built the first implementation. |
| Ongoing development | **Codex (GPT-6.3 Astra)** has handled feature improvements, new development, expansion and verification. |

## From two character files to a playable fight

In [Fighter](examples/fighter/README.md), Luna faces Sora in a one-round 3D match. Agent Idea received two rigged GLBs from Tripo Studio and used Claude for all five roles. The screenshot shows the original attachments alongside the final state of the mesh-slicing assignment. The first attempt failed after importing the models. The [trial log](docs/IMPLEMENTATION_STATUS.md#evidence-by-generation) follows the revisions through independent review.

![The two GLB attachments and all five roles in the Fighter project](docs/screenshots/fighter-pipeline.png)

These frames come from the fifth revision running on Windows in Godot 4.8 with Vulkan. In training, a light attack followed by a kick brought Sora from 100 to 84 HP.

![Luna lands the second hit of a combo against Sora](docs/screenshots/fighter-combat.png)

<details>
<summary>Optional finisher and reset test · stylized blood and dismemberment</summary>

Pressing E after a knockout cut the posed mesh into 14 pieces. All 14 settled on the arena floor. R restored both fighters and removed the debris. B kept the opponent intact. The impact frame took 258–330 ms in three repeated runs.

| At impact | After settling |
|---|---|
| ![The mesh separates during the finisher](docs/screenshots/fighter-execution.png) | ![The pieces come to rest and the rematch prompt appears](docs/screenshots/fighter-settled.png) |

</details>

## From two games to Mine Ring

[Quick Explorer](docs/EXPLORER.md) proposed turning a deduction into a shove. In [Fusion](examples/fusion/README.md), the number at E5 tells the player when pushing Sora onto F6 will trigger a mine. Agent Idea combined two read-only references with two character attachments. Claude handled Conversation, execution and reporting. OpenAI models coordinated and reviewed the work. After seeing the real-time version, the user proposed that both players choose privately and move together. Agent Idea added that mode and kept the original controls available.

| Real-time counter | Simultaneous decision |
| --- | --- |
| ![At E5 the number 4 is visible before a shove](docs/screenshots/fusion-readability.png) | ![Both fighters trigger mines on the fourth turn](docs/screenshots/fusion-simultaneous.png) |

In Godot 4.8, open the project and press F5. Use **M** to switch modes. In simultaneous mode choose a direction, then press **Enter**. Repeat D and Enter four times, waiting for each turn to finish, to reproduce the dual hit. **R** resets the round. The [external Windows Vulkan checks](docs/IMPLEMENTATION_STATUS.md#fusion--2027-01-02) passed on the saved build. Agent Idea retained an internal PARTIAL verdict because its restricted session could not run Godot.

## Key Capabilities

- **Project context.** Attach revocable read-only folders and optional shared or role-specific instructions. [Changes](docs/GETTING_STARTED.md#apply-or-review-conventions) trigger safe compaction and notification. A separate reviewer can advise on the instructions.
- **Built-in workflows.** Browse 24 skills and 28 methodologies, including [15 new pairs](docs/GETTING_STARTED.md#use-the-new-built-in-skills-and-methods) with worked examples. [Organizational design](docs/ORGANIZATION.md) and [slow mode](docs/BATCH_MODE.md) distinguish implemented features from proposals.

- **Five-Role Organization:** Conversation (front desk), Coordinator, Executor, Reviewer, and Reporter work through an in-memory router and DAG scheduler, while sessions are created and archived automatically as work finishes.
- **Desktop Workspace (Electron + Vue 3):** Multi-project switching, automatic empty/existing folder onboarding, VS Code-style split tabs per project, live Session Observer timelines, and categorized Settings dialogs.
- **OpenAI, Anthropic and xAI** can share a project. Assign a model per role or session. Store each key separately and opt in to [xAI image, speech and video generation](docs/GETTING_STARTED.md#use-xai-with-the-other-providers) independently.
- **Conversation cards** collect answers, approvals and plan feedback. Link a card to a checklist item or milestone to hold that work while independent items proceed.
- **Per-Project Isolated Sandboxes:**
  - **Linux & Containers:** Docker, containerd (`nerdctl`), Bubblewrap (`bwrap`), and rootless namespaces (`unshare` + `prlimit`) with `/workspace` mapping, virtual `agent` user, sandbox-local `sudo`, and container network policies (`none`, `allowlist`, `bridge`, `host`, custom DNS).
  - **Windows:** Native cross-compiled **AppContainer + Job Object** runner (`agent-idea-win-sandbox.exe`), **Sandboxie-Plus** box generation, **Windows Sandbox (`.wsb`)**, and **WSL/chroot**.
  - **Firmware & OS Development:** Built-in **QEMU / KVM / Hypervisor** runner (`x86_64`, `riscv64`, `arm`, `aarch64`) with per-architecture defaults and an image registry.
- **Skills & Built-in Features:** Clear split between runtime primitives (`image_generation`, `web_search`, `code_interpreter`, `file_search`, `apply_patch`, `workspace_exec`, `qemu_emulator`) and bundled workflow skills (`imagegen`, `web-research`, `patch-and-verify`, `qemu-firmware-emulator`, `api-contract-testing`), with read-only filesystem enforcement and App-Wide / Project-Wide inheritance.

## Quick Start

```bash
corepack pnpm install
corepack pnpm -r build
corepack pnpm test
./apps/desktop/node_modules/.bin/electron ./apps/desktop --no-sandbox
```

See [Getting Started](docs/GETTING_STARTED.md) for prerequisites and live API testing.
