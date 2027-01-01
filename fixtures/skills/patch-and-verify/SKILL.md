---
name: patch-and-verify
description: Apply focused diffs and verify each requested target against its actual entry point, package and runtime behavior within project grants.
---

# Patch and verification workflow

Use this skill for focused implementation and verification. For an audit or review, keep the evaluated files unchanged and record the finding. A repair needs its own implementation assignment.

## Guidelines

1. **Read Before Editing**:
   - Use `builtin.file_search` and `workspace.read` to inspect exact target lines before editing.
2. **Focused changes**
   - Apply minimal, focused edits using `builtin.apply_patch` without unrelated refactoring.
3. **Sandboxed Verification**:
   - Run relevant typecheck, build, and test commands via `builtin.workspace_exec` inside the project's isolated sandbox (`TRUSTED_HOST_EXECUTION` required for command execution).
   - In restricted mode use `deliverable.inspect` and `deliverable.verify` for static or isolated browser checks. Record unavailable commands as unrun. Keep fixture assertions tied to a terminal result and a failing control.
4. **Delivery**:
   - Compare the reviewed file list with the candidate. Verify new assets are in the offline package, test a clean extraction and retain previous working fallbacks. Report source sync and native startup separately.

## Match evidence to the target

- For each requested output record the original clause, platform, implementation constraints, entry point, expected user action, verification environment, observed result and gaps. Identify the build by revision or digest. Separate external reports from direct checks.
- Trace the packaged entry point to the process performing the work. For a playable C++ Vulkan request, check the native build, live presentation, input, scene updates and retry using the Vulkan checks in `3d-renderer-architecture`. A launcher opening HTML proves web startup. A CLI writing a PPM proves image export. Preserve both results without crediting either as a playable native game.
- For Godot with Vulkan, trace `project.godot` to its main scene and follow the Godot checks in `3d-renderer-architecture/examples/vulkan-checks.md`. Keep editor import diagnostics, windowed device evidence and interaction results separate.
- Report an absent implementation as a defect. If only execution is unavailable, mark it unrun and state which evidence is missing. Never replace the requested deliverable with a convenient test or silently change the target because of a tool restriction.

## Handoff checklist

- For a selected GLB, carry the source message and attachment ID through intake. Only the assigned Executor can invoke `attachments.import_model`. Use `{"id":"<attachment-id>","path":"assets/hero.glb","offline":true}` for an offline web target. Compare returned SHA-256 with the immutable manifest. Do not copy base64 through chat, overwrite an existing different asset or invent an ID. Include the original and both generated scripts in the offline allowlist.
- For Godot or another native target, use `{"id":"<assigned-id>","path":"assets/hero-native.glb","offline":false}` to import only the binary. If the target rejects meshopt or quantization, retain the source manifest and request a compatible derivative as a separate attachment. Bind its new ID and digest to the assignment, verify the returned hash, then repeat the target import on a clean copy. Keep rejected inputs outside the active Godot resource tree.

- Include the requested behavior, exact changed paths, evidence per criterion, unavailable checks and residual risk. Use runtime documents for handoffs. A handoff file cannot satisfy an implementation request by itself.
- Batch independent source reads. If a diagnostic answers the question, apply the production change before adding another probe. Keep the last two available rounds for verification and a handoff. An offline script can expose the loaded object in a browser fixture. A sandboxed page cannot fetch a local sidecar as arbitrary text.
- File search ranks path tokens. Inspect the fallback notice and read the actual contents before relying on a match. After a failed multi-file patch, read every target again before retrying.
- Keep independent work runnable. An unavailable native toolchain need not block UI integration. Review generated art with the actual scene before accepting it. When a browser fixture reports partial results, include its failing assertion even if the page loads.
- Use the current attempt's handoff path. Preserve the previous findings and explain each correction. With a pending browser fixture provide a terminal assertion such as `{"selector":"#out","expectText":"PASS"}`. If multiple renderer passes exceed the default 30 seconds, collect the failing phase and request an explicit bounded deadline up to 90 seconds. A timeout still requires investigation.
