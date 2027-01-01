import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import {
  generateSandboxieIniSection,
  generateWindowsSandboxWsb,
  getSandboxieBoxName,
  resolveWinAppContainerBinary,
} from './windows-sandbox.js';

export type SandboxBackendKind =
  | 'docker'
  | 'containerd'
  | 'linux-bwrap'
  | 'linux-unshare'
  | 'windows-appcontainer'
  | 'sandboxie-plus'
  | 'wsl-chroot'
  | 'windows-hypervisor'
  | 'qemu'
  | 'macos-seatbelt'
  | 'prlimit-sanitized-env'
  | 'sanitized-env';

export type SandboxBackendPreference = 'auto' | SandboxBackendKind;

export interface SandboxBackendDescriptor {
  id: SandboxBackendKind;
  label: string;
  available: boolean;
  isolationLevel: 'hypervisor-vm' | 'oci-container' | 'os-namespace' | 'chroot' | 'process-rlimit';
  notes: string;
}

export interface SystemSandboxCapabilities {
  platform: NodeJS.Platform;
  backend: SandboxBackendKind;
  networkIsolationSupported: boolean;
  filesystemIsolationSupported: boolean;
  resourceLimitsSupported: boolean;
  dockerAvailable: boolean;
  containerdAvailable: boolean;
  bwrapAvailable: boolean;
  unshareNetAvailable: boolean;
  chrootAvailable: boolean;
  wslAvailable: boolean;
  hypervisorAvailable: boolean;
  qemuAvailable: boolean;
  prlimitAvailable: boolean;
  seatbeltAvailable: boolean;
  backends: SandboxBackendDescriptor[];
}

export type ContainerNetworkMode = 'none' | 'bridge' | 'host' | 'allowlist';

export interface SandboxExecOptions {
  projectId?: string;
  sandboxRootDir?: string;
  preferredBackend?: SandboxBackendPreference;
  dockerImage?: string;
  memoryLimitMb?: number;
  cpuLimit?: number;
  wslDistro?: string;
  chrootRootfs?: string;
  sandboxieBoxPrefix?: string;
  vGpu?: boolean;
  workspaceRoot: string;
  writable: boolean;
  readOnlyMounts?: string[];
  allowNetwork?: boolean;
  networkMode?: ContainerNetworkMode;
  allowedHosts?: string[];
  dnsServers?: string[];
  timeoutMs?: number;
  maxBufferBytes?: number;
  stdin?: string;
}

export interface SandboxExecResult {
  stdout: string;
  projectId: string;
  backend: SandboxBackendKind;
  sandboxStateDir: string;
  networkIsolated: boolean;
  filesystemIsolated: boolean;
  writable: boolean;
  strippedEnvCount: number;
}

let cachedCapabilities: SystemSandboxCapabilities | null = null;

function canRunProbe(bin: string, args: string[]): boolean {
  try {
    execFileSync(bin, args, { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export function detectSystemSandbox(forceRefresh = false): SystemSandboxCapabilities {
  if (cachedCapabilities && !forceRefresh) return cachedCapabilities;

  const platform = process.platform;
  let dockerAvailable = false;
  let containerdAvailable = false;
  let bwrapAvailable = false;
  let unshareNetAvailable = false;
  let chrootAvailable = false;
  let wslAvailable = false;
  let hypervisorAvailable = false;
  let winAppContainerAvailable = false;
  let sandboxieAvailable = false;
  let qemuAvailable = false;
  let prlimitAvailable = false;
  let seatbeltAvailable = false;
  let backend: SandboxBackendKind = 'sanitized-env';

  const winSandboxBin = resolveWinAppContainerBinary();

  dockerAvailable = canRunProbe('docker', ['info']);
  containerdAvailable = canRunProbe('nerdctl', ['info']);
  qemuAvailable = canRunProbe('qemu-system-x86_64', ['--version']);

  if (platform === 'linux') {
    bwrapAvailable = canRunProbe('bwrap', ['--ro-bind', '/', '/', 'true']);
    unshareNetAvailable = canRunProbe('unshare', ['-r', '-n', 'true']);
    prlimitAvailable = canRunProbe('prlimit', ['--cpu=30', 'true']);
    chrootAvailable = existsSync('/usr/sbin/chroot') || existsSync('/sbin/chroot');

    if (bwrapAvailable) {
      backend = 'linux-bwrap';
    } else if (unshareNetAvailable) {
      backend = 'linux-unshare';
    } else if (prlimitAvailable) {
      backend = 'prlimit-sanitized-env';
    }
  } else if (platform === 'darwin') {
    seatbeltAvailable = existsSync('/usr/bin/sandbox-exec');
    if (seatbeltAvailable) {
      backend = 'macos-seatbelt';
    }
  } else if (platform === 'win32') {
    wslAvailable = canRunProbe('wsl.exe', ['--status']);
    hypervisorAvailable = wslAvailable || existsSync('C:\\Windows\\System32\\WindowsSandbox.exe');
    winAppContainerAvailable = winSandboxBin !== null;
    sandboxieAvailable =
      existsSync('C:\\Program Files\\Sandboxie-Plus\\Start.exe') ||
      existsSync('C:\\Program Files\\Sandboxie\\Start.exe');
    if (winAppContainerAvailable) {
      backend = 'windows-appcontainer';
    } else if (sandboxieAvailable) {
      backend = 'sandboxie-plus';
    } else if (wslAvailable) {
      backend = 'wsl-chroot';
    }
  }

  const backends: SandboxBackendDescriptor[] = [
    {
      id: 'docker',
      label: 'Docker Container (per-project OCI)',
      available: dockerAvailable,
      isolationLevel: 'oci-container',
      notes: 'Per-project ephemeral container with workspace bind mount and --network=none',
    },
    {
      id: 'containerd',
      label: 'containerd / nerdctl (per-project OCI)',
      available: containerdAvailable,
      isolationLevel: 'oci-container',
      notes: 'Rootless or daemon containerd OCI container isolation per project',
    },
    {
      id: 'linux-bwrap',
      label: 'Linux Bubblewrap (bwrap)',
      available: bwrapAvailable,
      isolationLevel: 'os-namespace',
      notes: 'Lightweight mount/PID/user/network namespace sandbox',
    },
    {
      id: 'linux-unshare',
      label: 'Linux Namespaces (unshare + prlimit)',
      available: unshareNetAvailable,
      isolationLevel: 'os-namespace',
      notes: 'Rootless user & network namespace isolation with rlimit caps',
    },
    {
      id: 'wsl-chroot',
      label: 'WSL / chroot Isolated Rootfs',
      available: wslAvailable || chrootAvailable,
      isolationLevel: 'chroot',
      notes: platform === 'win32' ? 'Windows WSL2 distro + chroot isolation' : 'Linux chroot rootfs binary present',
    },
    {
      id: 'windows-appcontainer',
      label: 'Windows AppContainer + Job Object (Adapted Native)',
      available: winAppContainerAvailable,
      isolationLevel: 'os-namespace',
      notes: 'Zero-driver native Win32 AppContainer + NTFS ACLs + KILL_ON_JOB_CLOSE (bundled C runner)',
    },
    {
      id: 'sandboxie-plus',
      label: 'Sandboxie-Plus (GPLv3 Per-Project Box)',
      available: sandboxieAvailable,
      isolationLevel: 'os-namespace',
      notes: 'Kernel FS/Registry virtualization per project via Start.exe /box:agent_idea_<id>',
    },
    {
      id: 'windows-hypervisor',
      label: 'Windows Hypervisor / Windows Sandbox (.wsb)',
      available: hypervisorAvailable,
      isolationLevel: 'hypervisor-vm',
      notes: 'Hardware VM isolation on Windows hosts (Hyper-V / .wsb microVM)',
    },
    {
      id: 'qemu',
      label: 'QEMU MicroVM (qemu-system-x86_64)',
      available: qemuAvailable,
      isolationLevel: 'hypervisor-vm',
      notes: 'Full VM isolation via QEMU (requires configured VM image/kernel)',
    },
    {
      id: 'macos-seatbelt',
      label: 'macOS Seatbelt (sandbox-exec)',
      available: seatbeltAvailable,
      isolationLevel: 'os-namespace',
      notes: 'Apple Seatbelt deny-default profile scoped to workspace',
    },
    {
      id: 'prlimit-sanitized-env',
      label: 'Process rlimit + Sanitized Env',
      available: prlimitAvailable,
      isolationLevel: 'process-rlimit',
      notes: 'CPU/file-size resource caps + secret-stripped per-project HOME',
    },
    {
      id: 'sanitized-env',
      label: 'Sanitized Env + Workspace CWD',
      available: true,
      isolationLevel: 'process-rlimit',
      notes: 'Baseline secret stripping and per-project HOME/TMPDIR isolation',
    },
  ];

  cachedCapabilities = {
    platform,
    backend,
    networkIsolationSupported:
      dockerAvailable || containerdAvailable || bwrapAvailable || unshareNetAvailable || seatbeltAvailable,
    filesystemIsolationSupported: dockerAvailable || containerdAvailable || bwrapAvailable || seatbeltAvailable,
    resourceLimitsSupported: prlimitAvailable || dockerAvailable || containerdAvailable,
    dockerAvailable,
    containerdAvailable,
    bwrapAvailable,
    unshareNetAvailable,
    chrootAvailable,
    wslAvailable,
    hypervisorAvailable,
    qemuAvailable,
    prlimitAvailable,
    seatbeltAvailable,
    backends,
  };
  return cachedCapabilities;
}

export function resolveSandboxBackend(
  preferred: SandboxBackendPreference | undefined,
  caps: SystemSandboxCapabilities,
): SandboxBackendKind {
  if (!preferred || preferred === 'auto') {
    return caps.backend;
  }
  const match = caps.backends.find((b) => b.id === preferred);
  if (!match || !match.available) {
    throw new Error(`SANDBOX_BACKEND_UNAVAILABLE:${preferred}`);
  }
  return preferred;
}

const ENV_ALLOWLIST = new Set([
  'PATH',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TZ',
  'SYSTEMROOT',
  'COMSPEC',
  'WINDIR',
]);

export function buildSanitizedEnv(
  sandboxHome: string,
  sandboxTmp: string,
  projectId: string,
  readOnlyMounts: string[] = [],
  sandboxBinDir?: string,
): { env: NodeJS.ProcessEnv; strippedCount: number } {
  const clean: NodeJS.ProcessEnv = {};
  let strippedCount = 0;

  for (const [k, v] of Object.entries(process.env)) {
    if (ENV_ALLOWLIST.has(k) && v !== undefined) {
      clean[k] = v;
    } else {
      strippedCount += 1;
    }
  }

  clean.HOME = sandboxHome;
  clean.USERPROFILE = sandboxHome;
  clean.USER = 'agent';
  clean.LOGNAME = 'agent';
  clean.TMPDIR = sandboxTmp;
  clean.TMP = sandboxTmp;
  clean.TEMP = sandboxTmp;
  clean.AGENT_IDEA_SANDBOX = '1';
  clean.AGENT_IDEA_PROJECT_ID = projectId;
  if (sandboxBinDir) {
    clean.PATH = clean.PATH ? `${sandboxBinDir}:${clean.PATH}` : sandboxBinDir;
  }
  if (readOnlyMounts.length > 0) {
    clean.AGENT_IDEA_SKILL_ROOTS = readOnlyMounts.map((p) => resolve(p)).join(':');
  }

  return { env: clean, strippedCount };
}

function ensureSandboxSudoShim(sandboxBinDir: string): void {
  mkdirSync(sandboxBinDir, { recursive: true });
  const sudoPath = join(sandboxBinDir, 'sudo');
  const script = `#!/bin/sh
# Sandbox-local sudo: runs commands as virtual UID 0 inside the isolated sandbox namespace only
while [ "$#" -gt 0 ]; do
  case "$1" in
    -n|-E|-H|-S|-i|-s|-k|-K) shift ;;
    -u|-g|-p) shift 2 ;;
    --) shift; break ;;
    -*) shift ;;
    *) break ;;
  esac
done
exec "$@"
`;
  writeFileSync(sudoPath, script, 'utf8');
  try {
    chmodSync(sudoPath, 0o755);
  } catch {
    // Non-POSIX hosts
  }
}

function buildSeatbeltProfile(workspaceRoot: string, writable: boolean, allowNetwork: boolean): string {
  const escapedWs = resolve(workspaceRoot).replace(/"/g, '\\"');
  const lines = [
    '(version 1)',
    '(deny default)',
    '(allow process*)',
    '(allow sysctl-read)',
    '(allow file-read*)',
    '(allow file-write* (subpath "/tmp") (subpath "/private/tmp"))',
  ];
  if (writable) {
    lines.push(`(allow file-write* (subpath "${escapedWs}"))`);
  }
  if (allowNetwork) {
    lines.push('(allow network*)');
  }
  return lines.join(' ');
}

export function runInSystemSandbox(
  command: string,
  args: string[],
  options: SandboxExecOptions,
): SandboxExecResult {
  const caps = detectSystemSandbox();
  const chosenBackend = resolveSandboxBackend(options.preferredBackend, caps);
  const projectId = options.projectId ?? 'default';
  const wsRoot = resolve(options.workspaceRoot);
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxBufferBytes = options.maxBufferBytes ?? 1024 * 1024;
  const effectiveNetworkMode: ContainerNetworkMode =
    options.networkMode ?? (options.allowNetwork ? 'bridge' : 'none');
  const allowNetwork = effectiveNetworkMode !== 'none';

  const baseDir = options.sandboxRootDir
    ? join(resolve(options.sandboxRootDir), projectId)
    : mkdtempSync(join(tmpdir(), `agent-idea-sbx-${projectId}-`));
  const ephemeral = !options.sandboxRootDir;
  const sandboxHome = join(baseDir, 'home');
  const sandboxTmp = join(baseDir, 'tmp');
  const sandboxBin = join(baseDir, 'bin');
  mkdirSync(sandboxHome, { recursive: true });
  mkdirSync(sandboxTmp, { recursive: true });
  ensureSandboxSudoShim(sandboxBin);

  const roMounts = (options.readOnlyMounts ?? []).map((p) => resolve(p)).filter((p) => existsSync(p));
  const { env, strippedCount } = buildSanitizedEnv(sandboxHome, sandboxTmp, projectId, roMounts, sandboxBin);

  let execBin = command;
  let execArgs = [...args];
  let networkIsolated = false;
  let filesystemIsolated = false;

  try {
    if (chosenBackend === 'docker' || chosenBackend === 'containerd') {
      const runtimeBin = chosenBackend === 'docker' ? 'docker' : 'nerdctl';
      const image = options.dockerImage ?? 'node:22-alpine';
      const memMb = Math.min(Math.max(options.memoryLimitMb ?? 1024, 128), 16384);
      const cpus = Math.min(Math.max(options.cpuLimit ?? 2, 1), 32);
      const mountMode = options.writable ? 'rw' : 'ro';
      const roContainerPaths: string[] = [];
      const roMountFlags = roMounts.flatMap((dir, idx) => {
        const containerPath = `/skills/${basename(dir) || `skill-${idx}`}`;
        roContainerPaths.push(containerPath);
        return ['-v', `${dir}:${containerPath}:ro`];
      });
      const netFlag =
        effectiveNetworkMode === 'none'
          ? '--network=none'
          : effectiveNetworkMode === 'host'
            ? '--network=host'
            : '--network=bridge';
      const dnsFlags =
        allowNetwork && options.dnsServers
          ? options.dnsServers.filter((d) => d.trim()).flatMap((d) => ['--dns', d.trim()])
          : [];
      const allowlistEnv =
        effectiveNetworkMode === 'allowlist' && options.allowedHosts && options.allowedHosts.length > 0
          ? ['-e', `AGENT_IDEA_ALLOWED_HOSTS=${options.allowedHosts.join(',')}`]
          : [];
      const containerArgs = [
        'run',
        '--rm',
        '--init',
        '--label',
        `agent-idea.project=${projectId}`,
        netFlag,
        ...dnsFlags,
        `--memory=${memMb}m`,
        `--cpus=${cpus}`,
        '-v',
        `${wsRoot}:/workspace:${mountMode}`,
        '-v',
        `${sandboxHome}:/home/agent:rw`,
        '-v',
        `${sandboxBin}:/sandbox-bin:ro`,
        ...roMountFlags,
        '-w',
        '/workspace',
        '-e',
        'HOME=/home/agent',
        '-e',
        'USER=agent',
        '-e',
        'LOGNAME=agent',
        '-e',
        'PATH=/sandbox-bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        '-e',
        'AGENT_IDEA_SANDBOX=1',
        '-e',
        `AGENT_IDEA_PROJECT_ID=${projectId}`,
        '-e',
        'AGENT_IDEA_WORKSPACE=/workspace',
        ...(roContainerPaths.length > 0 ? ['-e', `AGENT_IDEA_SKILL_ROOTS=${roContainerPaths.join(':')}`] : []),
        ...allowlistEnv,
        image,
        command,
        ...args,
      ];
      execBin = runtimeBin;
      execArgs = containerArgs;
      networkIsolated = !allowNetwork;
      filesystemIsolated = true;
    } else if (chosenBackend === 'linux-bwrap') {
      const bwrapArgs = [
        '--unshare-user',
        '--uid',
        '0',
        '--gid',
        '0',
        '--die-with-parent',
        '--new-session',
        ...(allowNetwork ? [] : ['--unshare-net']),
        '--ro-bind',
        '/usr',
        '/usr',
        '--ro-bind',
        '/bin',
        '/bin',
        '--ro-bind',
        '/lib',
        '/lib',
      ];
      if (existsSync('/lib64')) bwrapArgs.push('--ro-bind', '/lib64', '/lib64');
      if (existsSync('/etc')) bwrapArgs.push('--ro-bind', '/etc', '/etc');
      const bwrapSkills: string[] = [];
      roMounts.forEach((roDir, idx) => {
        const target = `/skills/${basename(roDir) || `skill-${idx}`}`;
        bwrapSkills.push(target);
        bwrapArgs.push('--ro-bind', roDir, target);
      });
      bwrapArgs.push(
        '--proc',
        '/proc',
        '--dev',
        '/dev',
        '--tmpfs',
        '/tmp',
        '--bind',
        sandboxHome,
        '/home/agent',
        '--ro-bind',
        sandboxBin,
        '/sandbox-bin',
        options.writable ? '--bind' : '--ro-bind',
        wsRoot,
        '/workspace',
        '--chdir',
        '/workspace',
        '--setenv',
        'HOME',
        '/home/agent',
        '--setenv',
        'AGENT_IDEA_WORKSPACE',
        '/workspace',
        ...(bwrapSkills.length > 0 ? ['--setenv', 'AGENT_IDEA_SKILL_ROOTS', bwrapSkills.join(':')] : []),
        '--',
        command,
        ...args,
      );
      execBin = 'bwrap';
      execArgs = bwrapArgs;
      networkIsolated = !allowNetwork;
      filesystemIsolated = true;
    } else if (chosenBackend === 'linux-unshare') {
      const unshareArgs = ['-r', ...(allowNetwork ? [] : ['-n']), '--'];
      if (caps.prlimitAvailable) {
        unshareArgs.push('prlimit', '--fsize=67108864', '--cpu=30', '--');
      }
      unshareArgs.push(command, ...args);
      execBin = 'unshare';
      execArgs = unshareArgs;
      networkIsolated = !allowNetwork;
    } else if (chosenBackend === 'macos-seatbelt') {
      const profile = buildSeatbeltProfile(wsRoot, options.writable, allowNetwork);
      execBin = '/usr/bin/sandbox-exec';
      execArgs = ['-p', profile, command, ...args];
      networkIsolated = !allowNetwork;
      filesystemIsolated = true;
    } else if (chosenBackend === 'prlimit-sanitized-env') {
      execBin = 'prlimit';
      execArgs = ['--fsize=67108864', '--cpu=30', '--', command, ...args];
    } else if (chosenBackend === 'windows-appcontainer') {
      const bin = resolveWinAppContainerBinary();
      if (!bin || process.platform !== 'win32') {
        throw new Error('SANDBOX_BACKEND_UNAVAILABLE:windows-appcontainer');
      }
      const winArgs = [
        '--project',
        projectId,
        '--workspace',
        wsRoot,
        ...(options.writable ? ['--writable'] : []),
        ...(allowNetwork ? ['--allow-network'] : []),
        ...roMounts.flatMap((m) => ['--ro-mount', m]),
        '--',
        command,
        ...args,
      ];
      execBin = bin;
      execArgs = winArgs;
      networkIsolated = !allowNetwork;
      filesystemIsolated = true;
    } else if (chosenBackend === 'sandboxie-plus') {
      const startExe = existsSync('C:\\Program Files\\Sandboxie-Plus\\Start.exe')
        ? 'C:\\Program Files\\Sandboxie-Plus\\Start.exe'
        : 'C:\\Program Files\\Sandboxie\\Start.exe';
      if (process.platform !== 'win32' || !existsSync(startExe)) {
        throw new Error('SANDBOX_BACKEND_UNAVAILABLE:sandboxie-plus');
      }
      const iniSnippet = generateSandboxieIniSection({
        projectId,
        workspaceRoot: wsRoot,
        writable: options.writable,
        readOnlyMounts: roMounts,
        allowNetwork,
      });
      writeFileSync(join(baseDir, 'sandboxie-box.ini'), iniSnippet, 'utf8');
      execBin = startExe;
      execArgs = [`/box:${getSandboxieBoxName(projectId)}`, '/wait', command, ...args];
      networkIsolated = !allowNetwork;
      filesystemIsolated = true;
    } else if (chosenBackend === 'qemu' || chosenBackend === 'windows-hypervisor' || chosenBackend === 'wsl-chroot') {
      if (chosenBackend === 'wsl-chroot' && process.platform === 'win32') {
        execBin = 'wsl.exe';
        execArgs = [
          ...(options.wslDistro ? ['-d', options.wslDistro] : []),
          '--cd',
          wsRoot,
          '--',
          command,
          ...args,
        ];
        filesystemIsolated = true;
      } else if (chosenBackend === 'wsl-chroot' && options.chrootRootfs && existsSync(options.chrootRootfs)) {
        execBin = 'chroot';
        execArgs = [options.chrootRootfs, command, ...args];
        filesystemIsolated = true;
      } else if (chosenBackend === 'windows-hypervisor' && process.platform === 'win32') {
        const wsbXml = generateWindowsSandboxWsb({
          projectId,
          workspaceRoot: wsRoot,
          writable: options.writable,
          readOnlyMounts: roMounts,
          allowNetwork,
          startupCommand: [command, ...args].join(' '),
        });
        const wsbPath = join(baseDir, `${projectId}.wsb`);
        writeFileSync(wsbPath, wsbXml, 'utf8');
        execBin = 'WindowsSandbox.exe';
        execArgs = [wsbPath];
        networkIsolated = !allowNetwork;
        filesystemIsolated = true;
      } else {
        throw new Error(`SANDBOX_IMAGE_OR_ROOTFS_REQUIRED:${chosenBackend}`);
      }
    }

    const stdout = execFileSync(execBin, execArgs, {
      cwd: wsRoot,
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: maxBufferBytes,
      ...(options.stdin !== undefined ? { input: options.stdin } : {}),
    });

    return {
      stdout,
      projectId,
      backend: chosenBackend,
      sandboxStateDir: baseDir,
      networkIsolated,
      filesystemIsolated,
      writable: options.writable,
      strippedEnvCount: strippedCount,
    };
  } finally {
    if (ephemeral) {
      try {
        rmSync(baseDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup
      }
    }
  }
}
