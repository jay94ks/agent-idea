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
5. **Report what actually ran**
   - Record architecture, machine, accelerator, boot artifact and expected serial marker. Distinguish a missing emulator, a timeout and a guest failure. A guest boot cannot establish host graphics acceleration or a native application's rendering path.

## Minimal boot check

Keep the user project restricted unless it has an explicit host execution grant. Use a disposable workspace for a synthetic boot check. For x86 SeaBIOS on q35, put the boot sector at offset zero of a 1 MiB raw image. A standalone 512-byte file can produce “could not read the boot disk” even with the signature present. Use a test guest that writes a known marker to COM1 and resets.

```json
{"arch":"x86_64","machine":"q35","accel":"tcg","memoryMb":64,"drivePath":"boot.img","timeoutMs":8000}
```

Require the expected marker in stdout and a successful exit. A firmware banner alone proves only that the firmware started. For a timeout, inspect boot selection, disk geometry and serial configuration before increasing the deadline. Report TCG as software emulation.
