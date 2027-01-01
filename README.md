# Agent Idea — Collaborative Agent Runtime

[한국어 (Korean)](docs/ko/README.md) · [Getting Started](docs/GETTING_STARTED.md) · [Architecture](docs/ARCHITECTURE.md) · [Security & Sandboxing](docs/SECURITY.md) · [Milestones](MILESTONES.md) · [Implementation Status](docs/IMPLEMENTATION_STATUS.md)

**Agent Idea** is a local-first desktop and headless runtime for coordinating coding agents. Instead of locking work into a single linear chat, it separates intake, planning, execution, review, and reporting into specialized roles backed by isolated project workspaces, SQLite durability, and OS-level sandboxes.

> **Design Specifications:** [RUNTIME.md](RUNTIME.md) · [ROLE_PROMPTS.md](ROLE_PROMPTS.md) · [ADAPTIVE_MEMORY.md](ADAPTIVE_MEMORY.md) · [IMPLEMENTATION.md](IMPLEMENTATION.md)

---

## Key Capabilities

- **Five-Role Organization:** Conversation (front desk), Coordinator, Executor, Reviewer, and Reporter work through an in-memory router and DAG scheduler, while sessions are created and archived automatically as work finishes.
- **Desktop Workspace (Electron + Vue 3):** Multi-project switching, automatic empty/existing folder onboarding, VS Code-style split tabs per project, live Session Observer timelines, and categorized Settings dialogs.
- **Live OpenAI Integration & Caching:** Fetches the full model catalog dynamically from the OpenAI API, supports per-role and per-session model selection, caches static prompt prefixes with `prompt_cache_key`, and stores API keys via OS `safeStorage` or local AES-256-GCM encryption on Linux/WSL2.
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
