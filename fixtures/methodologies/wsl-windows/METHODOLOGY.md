---
name: wsl-windows
title: Working Across WSL and Windows
description: Choose a source of truth, map paths, isolate toolchains and verify the same revision on both sides. WSL과 Windows 간 빌드·전달·실행 검증.
tags: [wsl, windows, powershell, linux, interop, paths, verification]
recommendedRoles: [conversation, coordinator, executor, reviewer, reporter]
---

# Working across WSL and Windows

Use skill.wsl-windows for a quick pass. Start from the [worked examples](./examples/build-and-verify.md) and [blank handoff record](./files/verification.json). All operations remain subject to the application's permissions. Package examples are instructions for authorized operators and tools. They do not provide a command runner.

## 1. Choose where work lives

Name the source of truth, the writer, and which host must demonstrate the outcome. A Linux build can support a Windows product. The evidence for each stage has a distinct scope.

| Situation | Working location | Evidence to collect |
| --- | --- | --- |
| Windows source, Linux-heavy tests | A pinned WSL-native staging directory if permitted. Transfer exact source inputs including intended untracked edits. | Linux runtime and ABI, lockfile, command, exit and test results. Compare source to stage again after the run. |
| WSL source, Windows desktop or GPU | An approved, short Windows staging path with a new directory per candidate. | Windows import, actual executable, backend, device, screenshots, input trace and exit status. |
| Small read or inspection | An authorized read-only view, without a second writable checkout. | Alias, relative path and observed file identity. A reference can inform design. It cannot prove delivery. |
| Both hosts write generated files | Give each a private output directory. Serialize publication through the owner. | Producer, platform, settings, artifact hashes and explicit consuming step. |

Keep package stores, virtual environments, native addons, object trees, CMake caches and editor import caches on their respective hosts. Recreate dependencies from the pinned lockfile under the permitted install policy. Separate CPU architecture, ABI, SDK, driver and renderer differences from code defects.

## 2. Check authority before crossing

- Conversation records the requested outcome and target. Coordinator names a single writer, allowed paths, dependencies and acceptance criteria for each host. Resolve a conflicting source or a missing external approval through the desk when required.
- Executor uses only tools granted for this assignment. A shell, host process launch, external directory write, network fetch and disclosure to a provider each need their own applicable permission. RESTRICTED work can still inspect permitted source and propose an exact test. Record unperformed steps as NOT RUN. A backend label or accessible drive alone is insufficient evidence of filesystem or network isolation.
- Reviewer independently checks the candidate identity, what actually ran and any gaps. Reporter separates per-host observations, failed checks and unsupported claims. Never infer a Windows package, GPU run or interactive result from a Linux test count.

## 3. Resolve roots and arguments

Confirm the active shell, distribution, user, working directory, native executable and target. Use the configured distribution explicitly. Confirm the mapping at runtime. A Windows drive might mount somewhere other than `/mnt/c`. A Linux home belongs to one distribution. A Windows UNC view can refer to that same directory. A mapped view is still the original data.

Use argument arrays and explicit working directories. Keep redirection and pipelines in the intended shell. Prefer literal-path APIs in PowerShell. Do not interpolate project text into shell code. Check the native exit code immediately. If interop is unavailable, use an approved transfer route or report the missing step. Avoid changing global Git, WSL, mount or security settings.

Before any write, resolve both roots, the nearest existing parents and the intended relative child in their own host namespaces. Reject traversal, link or junction escapes, unexpected reparse points, devices, alternate data streams and ambiguous aliases. Check case-only pairs, trailing spaces or dots, reserved Windows names, path length and Unicode names before transferring a tree. Verify case sensitivity on the actual destination. Preserve file bytes and required executable bits explicitly. Handle CRLF, LF and BOM according to project policy. An intentional conversion creates a new artifact with its own digest.

## 4. Freeze, verify and return

1. Record the source revision and an allowlist of relative paths, sizes and digests, including intended dirty and new files. Include inputs needed to reproduce the build. A commit ID alone misses local edits. Use symbolic root names in shared records. Exclude credentials, private project state, nested Git metadata, socket files and unrelated content.
2. Use a new, empty, authorized destination for each run. Compare the complete input set before execution. Keep generated outputs separate. Compare the same inputs at source and destination again after execution. A new, missing or changed input means the previous result applies only to the previous snapshot. Stop publication and restage the affected revision. A matching digest establishes byte identity only.
3. Treat cross-host file notifications as hints. Check for creation, rename, change and deletion by reconciling the relevant inputs at safe boundaries and on reopen. Respect guidance compaction, revoked references, user stops and approval waits. Never resume from a stale lease.
4. Capture bounded logs and the actual target outcome. Report failure, cancellation or missing evidence independently for each stage. Stop only processes owned by this run. Retain failed evidence in approved storage. Never combine enumeration in one shell with deletion in another.
5. Return selected artifacts only after the owner confirms the same revision and destination. Avoid parallel writes and bulk synchronization. Protect unrelated changes. A read-only reference stays read-only throughout.

Further reading includes [Microsoft's filesystem and interoperability guide](https://learn.microsoft.com/en-us/windows/wsl/filesystems), [WSL commands](https://learn.microsoft.com/en-us/windows/wsl/basic-commands), [case sensitivity](https://learn.microsoft.com/en-us/windows/wsl/case-sensitivity) and [Git setup](https://learn.microsoft.com/en-us/windows/wsl/tutorials/wsl-git).
