import { accessSync, constants, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { assertPathWithinRoot } from './artifact-store.js';
import { type SandboxExecResult, runInSystemSandbox } from './sandbox.js';
import type { ToolGatewayContext } from './tool-gateway.js';

export type TargetArchitecture = 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
export type EmulatorAccelMode = 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg';

export interface EmulatorArchSupport {
  arch: TargetArchitecture;
  binary: string;
  available: boolean;
  defaultMachine: string;
}

export interface EmulatorCapabilities {
  kvmAvailable: boolean;
  hvfAvailable: boolean;
  whpxAvailable: boolean;
  architectures: EmulatorArchSupport[];
}

export interface QemuRunOptions {
  arch: TargetArchitecture;
  accel?: EmulatorAccelMode;
  machine?: string;
  memoryMb?: number;
  kernelPath?: string;
  biosOrFirmwarePath?: string;
  initrdPath?: string;
  drivePath?: string;
  appendArgs?: string;
  allowNetwork?: boolean;
  timeoutMs?: number;
}

export interface QemuRunResult extends SandboxExecResult {
  arch: TargetArchitecture;
  binary: string;
  accel: 'kvm' | 'hvf' | 'whpx' | 'tcg';
  qemuArgs: string[];
}

const ARCH_SPECS: Array<{ arch: TargetArchitecture; binary: string; defaultMachine: string }> = [
  { arch: 'x86_64', binary: 'qemu-system-x86_64', defaultMachine: 'q35' },
  { arch: 'aarch64', binary: 'qemu-system-aarch64', defaultMachine: 'virt' },
  { arch: 'riscv64', binary: 'qemu-system-riscv64', defaultMachine: 'virt' },
  { arch: 'arm', binary: 'qemu-system-arm', defaultMachine: 'virt' },
];

function hasExecutable(bin: string): boolean {
  try {
    execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export function isKvmAccessible(): boolean {
  if (process.platform !== 'linux' || !existsSync('/dev/kvm')) return false;
  try {
    accessSync('/dev/kvm', constants.R_OK | constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function detectEmulatorCapabilities(): EmulatorCapabilities {
  return {
    kvmAvailable: isKvmAccessible(),
    hvfAvailable: process.platform === 'darwin',
    whpxAvailable: process.platform === 'win32',
    architectures: ARCH_SPECS.map((s) => ({
      arch: s.arch,
      binary: s.binary,
      available: hasExecutable(s.binary),
      defaultMachine: s.defaultMachine,
    })),
  };
}

export function buildQemuSandboxCommand(
  workspaceRoot: string,
  options: QemuRunOptions,
): { binary: string; args: string[]; accel: 'kvm' | 'hvf' | 'whpx' | 'tcg' } {
  const spec = ARCH_SPECS.find((s) => s.arch === options.arch);
  if (!spec) {
    throw new Error(`UNSUPPORTED_TARGET_ARCH:${options.arch}`);
  }

  let accel: 'kvm' | 'hvf' | 'whpx' | 'tcg' = 'tcg';
  const requestedAccel = options.accel ?? 'auto';
  if (requestedAccel === 'auto') {
    if (options.arch === 'x86_64' && process.arch === 'x64' && isKvmAccessible()) {
      accel = 'kvm';
    } else if (process.platform === 'darwin' && options.arch === 'aarch64' && process.arch === 'arm64') {
      accel = 'hvf';
    }
  } else {
    accel = requestedAccel;
  }

  const machine = options.machine ?? spec.defaultMachine;
  const memoryMb = Math.min(Math.max(options.memoryMb ?? 256, 32), 2048);
  const args: string[] = [
    '-machine',
    machine,
    '-accel',
    accel,
    '-m',
    String(memoryMb),
    '-nographic',
    '-no-reboot',
  ];

  if (!options.allowNetwork) {
    args.push('-nic', 'none');
  }

  if (options.biosOrFirmwarePath) {
    const safeBios = assertPathWithinRoot(workspaceRoot, options.biosOrFirmwarePath);
    args.push('-bios', safeBios);
  }
  if (options.kernelPath) {
    const safeKernel = assertPathWithinRoot(workspaceRoot, options.kernelPath);
    args.push('-kernel', safeKernel);
  }
  if (options.initrdPath) {
    const safeInitrd = assertPathWithinRoot(workspaceRoot, options.initrdPath);
    args.push('-initrd', safeInitrd);
  }
  if (options.drivePath) {
    const safeDrive = assertPathWithinRoot(workspaceRoot, options.drivePath);
    args.push('-drive', `file=${safeDrive},format=raw,if=virtio`);
  }
  if (options.appendArgs && options.kernelPath) {
    args.push('-append', options.appendArgs);
  }

  return { binary: spec.binary, args, accel };
}

export function runFirmwareInQemuSandbox(
  ctx: ToolGatewayContext,
  options: QemuRunOptions,
): QemuRunResult {
  if (!ctx.fenceValid) {
    throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
  }
  if (ctx.executionMode === 'RESTRICTED') {
    throw new Error(`EMULATOR_DENIED_IN_RESTRICTED_MODE:${options.arch}`);
  }
  if (ctx.role !== 'executor' && ctx.role !== 'reviewer' && ctx.role !== 'reporter') {
    throw new Error(`EMULATOR_DENIED_FOR_ROLE:${ctx.role}`);
  }

  const built = buildQemuSandboxCommand(ctx.workspaceRoot, options);
  const sbxRes = runInSystemSandbox(built.binary, built.args, {
    projectId: ctx.projectId,
    preferredBackend: ctx.preferredSandboxBackend,
    sandboxRootDir: ctx.sandboxRootDir,
    workspaceRoot: ctx.workspaceRoot,
    readOnlyMounts: ctx.readOnlySkillRoots,
    writable: ctx.role === 'executor' && ctx.writable,
    allowNetwork: options.allowNetwork ?? false,
    timeoutMs: options.timeoutMs ?? 15_000,
  });

  return {
    ...sbxRes,
    arch: options.arch,
    binary: built.binary,
    accel: built.accel,
    qemuArgs: built.args,
  };
}
