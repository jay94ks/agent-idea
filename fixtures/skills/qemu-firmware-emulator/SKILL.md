---
name: qemu-firmware-emulator
description: Develop, cross-compile, and boot standalone firmware, OS kernels, and bare-metal binaries inside an isolated QEMU/KVM/Hypervisor sandbox across x86_64, riscv64, arm, and aarch64.
---

# QEMU / KVM / Hypervisor Firmware & OS Emulator Skill

Use this skill when the project targets non-host architectures (`riscv64`, `aarch64`, `arm`, `x86_64`) or builds standalone firmware, bootloaders, or operating system kernels.

## Guidelines

1. **Inspect Host Emulator Capabilities First**:
   - Query available QEMU binaries (`qemu-system-x86_64`, `qemu-system-riscv64`, `qemu-system-arm`, `qemu-system-aarch64`) and acceleration (`kvm`, `hvf`, `whpx`, `tcg`).
2. **Workspace Containment & Read-Only Skills**:
   - Place all built artifacts (`kernel.elf`, `bios.bin`, `initrd.img`, disk images) inside the assigned project workspace.
   - Do not attempt to reference host files outside the workspace; `buildQemuSandboxCommand` enforces path containment.
3. **Deterministic Serial Verification**:
   - Boot with `-nographic -no-reboot` and verify kernel/firmware output via serial console (`-serial mon:stdio` / `console=ttyS0`).
   - Keep networking disabled (`-nic none`) unless an explicit network capability is granted.
4. **Use `builtin.qemu_emulator`**:
   - Invoke `builtin.qemu_emulator` with `arch`, `kernelPath` or `biosOrFirmwarePath`, `machine`, `memoryMb`, and `timeoutMs` to test firmware/kernel boots inside the project's isolated System Sandbox.
