---
name: patch-and-verify
description: Apply minimal atomic diffs via apply_patch and verify builds/tests inside the project's isolated System Sandbox.
---

# Atomic Patch & Sandbox Verification Workflow

Use this skill for code modifications that should be applied as clean, auditable patches and verified inside the project's sandbox.

## Guidelines

1. **Read Before Editing**:
   - Use `builtin.file_search` and `workspace.read` to inspect exact target lines before editing.
2. **Atomic Diffs**:
   - Apply minimal, focused edits using `builtin.apply_patch` without unrelated refactoring.
3. **Sandboxed Verification**:
   - Run relevant typecheck, build, and test commands via `builtin.workspace_exec` inside the project's isolated sandbox (`TRUSTED_HOST_EXECUTION` required for command execution).
