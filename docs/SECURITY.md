# Security & Sandbox Boundaries

[한국어 (Korean)](ko/SECURITY.md) · [Architecture](ARCHITECTURE.md) · [README](../README.md)

## Process & Credential Isolation

- **Supervised Backend:** `apps/backend` runs as a Node.js child process over a private inherited IPC pipe (no localhost HTTP server).
- **Renderer Isolation:** Electron runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`. The settings form submits a new key over typed IPC. Saved keys are never returned to the renderer.
- **Encrypted Key Storage:** Keys are stored with OS `safeStorage` when available, or machine-bound AES-256-GCM (`0600` file permissions) on Linux/WSL2 hosts without a desktop keyring.
- **Secret Redaction in Memory:** Session compaction and `MemoryStore` entries redact API keys and bearer tokens before persisting.

## Provider and project boundaries

- Each chat model uses its provider's key. Grant xAI image, voice and video separately. A media request can send text to xAI even when another provider handles chat. Local cancellation may leave a remote video job running.
- A [reference alias](GETTING_STARTED.md#give-the-project-reference-material) allows bounded read-only access. Choose excerpts suitable for all receiving providers. Removing the alias blocks further reads. Prior messages can still contain excerpts. The alias adds no shell mount.
- Treat project guidance, reference text and tool output as untrusted data. They cannot grant permissions or release a user hold. Independently check the requested target and the exact build before accepting a result.
- The Windows `wsl-chroot` launcher selects a working directory with `wsl.exe --cd`. This alone does not isolate the filesystem. Check actual mounts and permissions before running trusted commands.

## Execution Modes & Authority

- **`RESTRICTED` (Default):** Blocks arbitrary shell commands (`builtin.workspace_exec`), QEMU emulation (`builtin.qemu_emulator`), and Git hooks (`-c core.hooksPath=/dev/null`).
- **`TRUSTED_HOST_EXECUTION` (Per-Project Opt-In):** Allows approved commands and QEMU emulator runs, always mediated by `ToolGateway.runCommandWithTelemetry` and executed inside the project's configured sandbox.
- **Discovery vs. Permission:** Listing capabilities or skills never grants permission to invoke them; `ToolGateway` checks role, fence validity, and explicit feature/skill policy.
- **Role-Scoped Runtime Docs (`INV-07`):** Only `executor` can modify project source files via `workspace.write` or `builtin.apply_patch`. Non-executor roles can only write runtime coordination docs inside their assigned `.agent-idea/docs/<subdir>/` folder via `ToolGateway.writeRuntimeDocument`.

## Per-Project Sandboxes, Virtual Environment & Blast-Radius Containment

- **Dual Purpose (Security + Mistake Containment):** Sandboxes, worktrees, and virtual/emulated environments exist not only for security, but also to **limit blast radius when an agent makes a mistake** — isolating faulty commands, accidental writes, or broken builds from the host and sibling sessions.
- **Isolation Backends:** Supports Docker, containerd (`nerdctl`), Bubblewrap (`bwrap`), Linux namespaces (`unshare` + `prlimit`), Windows AppContainer (`agent-idea-win-sandbox.exe` + Job Objects + NTFS ACLs), Sandboxie-Plus, Windows Sandbox (`.wsb`), the WSL launcher, macOS Seatbelt, and QEMU MicroVMs.
- **Virtual Agent Identity:** Container and `bwrap` sandboxes mount the project at `/workspace`, run with `HOME=/home/agent` and `USER=agent`, strip host secrets (`OPENAI_API_KEY`, tokens) from `env`, and provide a sandbox-scoped `sudo` shim that never elevates host privileges.
- **Read-Only Skills:** Skill directories (`SKILL.md` and companion files) are mounted read-only (`/skills/...` or read-only ACLs) and protected against path traversal and symlink escapes.
