# Security & Sandbox Boundaries

[한국어 (Korean)](docs/ko/SECURITY.md) · [Architecture](ARCHITECTURE.md) · [README](../README.md)

## Process & Credential Isolation

- **Supervised Backend:** `apps/backend` runs as a Node.js child process over a private inherited IPC pipe (no localhost HTTP server).
- **Renderer Isolation:** Electron runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`. Raw API keys never enter the renderer.
- **Encrypted Key Storage:** Keys are stored with OS `safeStorage` when available, or machine-bound AES-256-GCM (`0600` file permissions) on Linux/WSL2 hosts without a desktop keyring.

## Execution Modes & Authority

- **`RESTRICTED` (Default):** Blocks arbitrary shell commands and Git hooks (`-c core.hooksPath=/dev/null`).
- **`TRUSTED_HOST_EXECUTION` (Per-Project Opt-In):** Allows approved commands and QEMU emulator runs, always mediated by `ToolGateway` and executed inside the project's configured sandbox.
- **Discovery vs. Permission:** Listing capabilities or skills never grants permission to invoke them; `ToolGateway` checks role, fence validity, and explicit feature/skill policy.

## Per-Project Sandboxes & Virtual Environment

- **Isolation Backends:** Supports Docker, containerd (`nerdctl`), Bubblewrap (`bwrap`), Linux namespaces (`unshare` + `prlimit`), Windows AppContainer (`agent-idea-win-sandbox.exe` + Job Objects + NTFS ACLs), Sandboxie-Plus, Windows Sandbox (`.wsb`), WSL/chroot, macOS Seatbelt, and QEMU MicroVMs.
- **Virtual Agent Identity:** Container and `bwrap` sandboxes mount the project at `/workspace`, run with `HOME=/home/agent` and `USER=agent`, strip host secrets (`OPENAI_API_KEY`, tokens) from `env`, and provide a sandbox-scoped `sudo` shim that never elevates host privileges.
- **Read-Only Skills:** Skill directories (`SKILL.md` and companion files) are mounted read-only (`/skills/...` or read-only ACLs) and protected against path traversal and symlink escapes.
