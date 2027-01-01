---
name: wsl-windows
description: Plan and verify work split between WSL and Windows, including PowerShell, Linux builds, path mapping, file handoff and desktop or GPU tests. Use for WSL 윈도우 교차 작업, 경로 변환, 파일 전달, 네이티브 빌드 or 실행 검증.
---

# Work across WSL and Windows

Use methodology.wsl-windows for the two directions, a worked example and a blank record. Apply this procedure when a task crosses hosts. Reading the package grants no shell, network, host or transfer rights.

1. **Locate the work.** Identify the authoritative checkout, current shell, named WSL distribution and user, target OS, required runtime and allowed roots. Ask which copy is authoritative only when existing project settings and evidence cannot settle it.
2. **Select a route.** Keep dependency installation and builds on the filesystem native to the toolchain when possible. Separate Linux and Windows caches, dependencies and build directories. Use one writer. For UI or device claims, reserve a run on the target OS.
3. **Check the boundary.** Use granted tools only. In RESTRICTED mode use allowed reads, prepare a reproducible plan and mark any unavailable execution NOT RUN. A read-only reference, a reachable mount or WSL interop cannot broaden a grant. Never use a second shell to bypass a denial.
4. **Map and stage.** Verify the distribution and actual mount mapping. Pass each path as a separate literal argument. Check canonical roots, links, junctions, case collisions and spaces. Copy only approved relative paths to a fresh destination. Exclude secrets, private records and caches. Check byte counts and SHA-256 against the pinned source.
5. **Verify and return.** Capture the host, executable version, command arguments, working directory alias, exit code and actual observed outcome. Recheck both manifests after the run. A change invalidates evidence for the new revision. Return only approved artifacts through the owning workspace. No recursive mirror, broad cleanup, implicit elevation or automatic switch to another distribution.
6. **Hand off.** Separate build, import, startup, interaction, device and packaging claims. Cite the tested revision, relative paths, failures and missing runs. A successful copy or a write receipt cannot certify a running program.
