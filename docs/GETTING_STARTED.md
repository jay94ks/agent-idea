# Getting Started

[한국어 (Korean)](docs/ko/GETTING_STARTED.md) · [README](../README.md) · [Architecture](ARCHITECTURE.md)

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

## Live OpenAI API Tests (Manual Opt-In)

```bash
OPENAI_API_KEY=sk-... corepack pnpm test:live
```

Without `OPENAI_API_KEY`, all automated tests run deterministically using `ScriptedTestProvider` and local mock fixtures.
