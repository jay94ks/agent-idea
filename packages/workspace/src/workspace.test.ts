import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '@agent-idea/contracts';
import {
  GitWorkspaceManager,
  ImmutableArtifactStore,
  type InfoPolicy,
  IntegrationQueue,
  ToolGateway,
  buildQemuSandboxCommand,
  canDiscloseTo,
  detectEmulatorCapabilities,
  generateSandboxieIniSection,
  generateWindowsSandboxWsb,
  mergeInfoPolicies,
  redactSecrets,
  resolveWinAppContainerBinary,
  runFirmwareInQemuSandbox,
} from './index.js';

describe('M1C Workspace, Git Integration & Security (INV-04, INV-11)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  function makeTempDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
  }

  it('INV-11: enforces information-flow tainting, blocks unknown classification, and redacts secrets', () => {
    const publicPolicy: InfoPolicy = {
      classification: 'PUBLIC',
      allowedRecipients: ['*'],
      allowedDestinations: ['local', 'openai'],
      retention: 'PROJECT',
    };
    const restrictedPolicy: InfoPolicy = {
      classification: 'RESTRICTED',
      allowedRecipients: ['proj-1', 'coord-1'],
      allowedDestinations: ['local'],
      retention: 'AUDIT',
    };

    const merged = mergeInfoPolicies([publicPolicy, restrictedPolicy]);
    expect(merged.classification).toBe('RESTRICTED');
    expect(merged.allowedDestinations).toEqual(['local']);
    expect(merged.allowedRecipients).toEqual(['proj-1', 'coord-1']);

    // Indirect disclosure to openai blocked
    expect(canDiscloseTo(merged, 'coord-1', 'openai').allowed).toBe(false);
    // Unknown classification denied
    expect(canDiscloseTo(undefined, 'coord-1', 'local').allowed).toBe(false);
    // Allowed local recipient
    expect(canDiscloseTo(merged, 'coord-1', 'local').allowed).toBe(true);

    expect(redactSecrets('key is sk-1234567890abcdef')).toBe('key is [REDACTED_API_KEY]');
    const secret = 'sk-ant-' + 'api03-example-unit-test';
    expect(redactSecrets(secret)).toBe('[REDACTED_API_KEY]');
    expect(redactSecrets('X-Api-Key: example_placeholder')).toBe('X-Api-Key: [REDACTED_API_KEY]');
    expect(redactSecrets('ANTHROPIC_API_KEY="unit-test"')).toBe('ANTHROPIC_API_KEY="[REDACTED_API_KEY]"');
    expect(JSON.parse(redactSecrets(JSON.stringify({ 'x-api-key': secret })))).toEqual({ 'x-api-key': '[REDACTED_API_KEY]' });
    expect(redactSecrets('Bearer xY.__test/value+token==')).toBe('Bearer [REDACTED_TOKEN]');
  });

  it('ToolGateway: enforces RESTRICTED mode, path traversal blocking, and role write boundaries', () => {
    const root = makeTempDir('agent-idea-gw-');
    writeFileSync(join(root, 'hello.txt'), 'world', 'utf8');
    const gw = new ToolGateway();

    expect(
      gw.readWorkspaceFile(
        {
          role: 'reviewer',
          executionMode: 'RESTRICTED',
          workspaceRoot: root,
          writable: false,
          fenceValid: true,
        },
        'hello.txt',
      ),
    ).toBe('world');

    // Path traversal blocked
    expect(() =>
      gw.readWorkspaceFile(
        {
          role: 'executor',
          executionMode: 'RESTRICTED',
          workspaceRoot: root,
          writable: true,
          fenceValid: true,
        },
        '../outside.txt',
      ),
    ).toThrow('PATH_TRAVERSAL_BLOCKED');

    // Reviewer cannot write
    expect(() =>
      gw.writeWorkspaceFile(
        {
          role: 'reviewer',
          executionMode: 'RESTRICTED',
          workspaceRoot: root,
          writable: true,
          fenceValid: true,
        },
        'hello.txt',
        'hacked',
      ),
    ).toThrow('WRITE_DENIED_FOR_ROLE');

    // Arbitrary command denied in RESTRICTED mode
    expect(() =>
      gw.runCommand(
        {
          role: 'executor',
          executionMode: 'RESTRICTED',
          workspaceRoot: root,
          writable: true,
          fenceValid: true,
        },
        'node',
        ['-e', 'console.log(1)'],
      ),
    ).toThrow('COMMAND_DENIED_IN_RESTRICTED_MODE');

    // Allowed in TRUSTED_HOST_EXECUTION
    const out = gw.runCommand(
      {
        role: 'executor',
        executionMode: 'TRUSTED_HOST_EXECUTION',
        workspaceRoot: root,
        writable: true,
        fenceValid: true,
      },
      'node',
      ['-e', 'console.log("ok")'],
    );
    expect(out.trim()).toBe('ok');
  });

  it('ImmutableArtifactStore & non-destructive folder import preserve originals', () => {
    const srcFolder = makeTempDir('agent-idea-src-');
    const managedRepo = makeTempDir('agent-idea-repo-');
    const wtRoot = makeTempDir('agent-idea-wt-');
    const storeRoot = makeTempDir('agent-idea-blobs-');

    mkdirSync(join(srcFolder, 'sub'), { recursive: true });
    writeFileSync(join(srcFolder, 'sub', 'data.txt'), 'original-bytes', 'utf8');

    const store = new ImmutableArtifactStore(storeRoot);
    const rec = store.ingestBytes(
      'art-1',
      'data.txt',
      Buffer.from('original-bytes'),
      'REFERENCE',
      'msg-1',
      {
        classification: 'INTERNAL',
        allowedRecipients: ['*'],
        allowedDestinations: ['local'],
        retention: 'PROJECT',
      },
    );
    expect(store.readBytes('art-1').toString('utf8')).toBe('original-bytes');
    expect(rec.sha256.length).toBe(64);

    const gitMgr = new GitWorkspaceManager(wtRoot);
    const head = gitMgr.importFolderBaseline(srcFolder, managedRepo);
    expect(head.length).toBe(40);
    expect(readFileSync(join(srcFolder, 'sub', 'data.txt'), 'utf8')).toBe('original-bytes');
  });

  it('INV-04 IntegrationQueue: enforces exact candidate == reviewed, CAS moved-HEAD rejection, and stabilization window', () => {
    const repo = makeTempDir('agent-idea-int-repo-');
    const wtRoot = makeTempDir('agent-idea-int-wt-');
    const clock = new FakeClock();
    const gitMgr = new GitWorkspaceManager(wtRoot);
    const baseHead = gitMgr.initManagedRepo(repo);

    // Create two isolated worktrees and commits
    const wt1 = gitMgr.createWorktree(repo, 'wt-1', baseHead, 'feat/one');
    writeFileSync(join(wt1, 'one.txt'), 'one\n', 'utf8');
    gitMgr.git(wt1, ['add', 'one.txt']);
    gitMgr.git(wt1, ['commit', '-m', 'feat: one']);
    const commit1 = gitMgr.getHead(wt1);

    const wt2 = gitMgr.createWorktree(repo, 'wt-2', baseHead, 'feat/two');
    writeFileSync(join(wt2, 'two.txt'), 'two\n', 'utf8');
    gitMgr.git(wt2, ['add', 'two.txt']);
    gitMgr.git(wt2, ['commit', '-m', 'feat: two']);
    const commit2 = gitMgr.getHead(wt2);

    const queue = new IntegrationQueue(gitMgr, clock, 120_000);
    const targetRef = 'refs/heads/main';
    // Ensure refs/heads/main points to baseHead
    gitMgr.git(repo, ['branch', '-f', 'main', baseHead]);

    queue.enqueue({
      requestId: 'req-1',
      workGroupId: 'wg-1',
      targetRef,
      sourceCommit: commit1,
      baseHeadAtEnqueue: baseHead,
    });
    queue.enqueue({
      requestId: 'req-2',
      workGroupId: 'wg-2',
      targetRef,
      sourceCommit: commit2,
      baseHeadAtEnqueue: baseHead,
    });

    // INV-04: mismatch between candidateCommit and reviewedCandidateCommit is rejected
    queue.reenterReady('req-1', targetRef, commit1, baseHead, 'PASS');
    const badReview = queue.tryPublish(repo, targetRef, 'req-1');
    expect(badReview.published).toBe(false);
    expect(badReview.reason).toBe('CANDIDATE_NOT_CURRENTLY_REVIEWED_PASS');

    // Exact match publishes via CAS
    queue.reenterReady('req-1', targetRef, commit1, commit1, 'PASS');
    const pub1 = queue.tryPublish(repo, targetRef, 'req-1');
    expect(pub1.published).toBe(true);
    expect(gitMgr.getHead(repo, targetRef)).toBe(commit1);

    // req-2 had baseHeadAtEnqueue = baseHead, which moved to commit1 -> displaced!
    queue.reenterReady('req-2', targetRef, commit2, commit2, 'PASS');
    const disp1 = queue.tryPublish(repo, targetRef, 'req-2');
    expect(disp1.published).toBe(false);
    expect(disp1.displaced).toBe(true);

    // Second displacement triggers 120s stabilization window for wg-2
    queue.reenterReady('req-2', targetRef, commit2, commit2, 'PASS');
    const disp2 = queue.tryPublish(repo, targetRef, 'req-2');
    expect(disp2.displaced).toBe(true);
    expect(queue.getStabilizationWindow(targetRef)?.groupId).toBe('wg-2');

    gitMgr.removeWorktree(repo, wt1);
    gitMgr.removeWorktree(repo, wt2);
  });

  it('System Sandbox: isolates env secrets, isolates HOME per project, enforces role read-only, and lists backends', () => {
    const root = makeTempDir('agent-idea-sbx-ws-');
    const sandboxRootDir = makeTempDir('agent-idea-sbx-root-');
    const gw = new ToolGateway();
    const caps = gw.getSandboxCapabilities();
    expect(caps.backends.some((b) => b.id === 'docker')).toBe(true);
    expect(caps.backends.some((b) => b.id === 'containerd')).toBe(true);
    expect(caps.backends.some((b) => b.id === 'qemu')).toBe(true);
    expect(caps.backends.some((b) => b.id === 'windows-hypervisor')).toBe(true);
    expect(caps.backends.some((b) => b.id === 'wsl-chroot')).toBe(true);

    const prevKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'sk-secret-must-not-leak';
    try {
      const resA = gw.runCommandWithTelemetry(
        {
          projectId: 'proj-alpha',
          sandboxRootDir,
          role: 'executor',
          executionMode: 'TRUSTED_HOST_EXECUTION',
          workspaceRoot: root,
          writable: true,
          fenceValid: true,
        },
        process.execPath,
        [
          '-e',
          'console.log(JSON.stringify({ sbx: process.env.AGENT_IDEA_SANDBOX, pid: process.env.AGENT_IDEA_PROJECT_ID, key: process.env.OPENAI_API_KEY ?? null, home: process.env.HOME }))',
        ],
      );
      const resB = gw.runCommandWithTelemetry(
        {
          projectId: 'proj-beta',
          sandboxRootDir,
          role: 'executor',
          executionMode: 'TRUSTED_HOST_EXECUTION',
          workspaceRoot: root,
          writable: true,
          fenceValid: true,
        },
        process.execPath,
        [
          '-e',
          'console.log(JSON.stringify({ pid: process.env.AGENT_IDEA_PROJECT_ID, home: process.env.HOME }))',
        ],
      );
      const parsedA = JSON.parse(resA.stdout.trim()) as { sbx: string; pid: string; key: string | null; home: string };
      const parsedB = JSON.parse(resB.stdout.trim()) as { pid: string; home: string };
      expect(parsedA.sbx).toBe('1');
      expect(parsedA.pid).toBe('proj-alpha');
      expect(parsedB.pid).toBe('proj-beta');
      expect(parsedA.key).toBeNull();
      expect(parsedA.home).not.toBe(process.env.HOME);
      expect(parsedA.home).not.toBe(parsedB.home);
      expect(resA.sandboxStateDir).not.toBe(resB.sandboxStateDir);
      expect(resA.backend).toBe(caps.backend);
      expect(resA.writable).toBe(true);
      expect(resA.strippedEnvCount).toBeGreaterThan(0);

      // Virtual agent account + sandbox-local sudo root (inside user namespace only)
      const sudoRes = gw.runCommandWithTelemetry(
        {
          projectId: 'proj-alpha',
          sandboxRootDir,
          role: 'executor',
          executionMode: 'TRUSTED_HOST_EXECUTION',
          workspaceRoot: root,
          writable: true,
          fenceValid: true,
        },
        'sh',
        ['-c', 'echo "$USER:$(sudo -n id -u)"'],
      );
      expect(sudoRes.stdout.trim()).toBe('agent:0');

      // Reviewer role is forced non-writable even if writable: true was requested
      const revRes = gw.runCommandWithTelemetry(
        {
          projectId: 'proj-alpha',
          sandboxRootDir,
          role: 'reviewer',
          executionMode: 'TRUSTED_HOST_EXECUTION',
          workspaceRoot: root,
          writable: true,
          fenceValid: true,
        },
        process.execPath,
        ['-e', 'console.log("ok")'],
      );
      expect(revRes.writable).toBe(false);
    } finally {
      if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevKey;
    }
  });

  it('Skill Read-Only Boundary: reads approved skill docs via FS, blocks unapproved/traversal/writes, and mounts ro in sandbox', () => {
    const wsRoot = makeTempDir('agent-idea-sk-ws-');
    const skillRoot = makeTempDir('agent-idea-sk-ro-');
    const unapprovedRoot = makeTempDir('agent-idea-sk-bad-');
    writeFileSync(join(skillRoot, 'SKILL.md'), '---\nname: test-sk\ndescription: ro\n---\nRead me', 'utf8');
    writeFileSync(join(unapprovedRoot, 'secret.txt'), 'secret', 'utf8');

    const gw = new ToolGateway();
    const ctx = {
      projectId: 'proj-sk',
      role: 'executor' as const,
      executionMode: 'TRUSTED_HOST_EXECUTION' as const,
      workspaceRoot: wsRoot,
      readOnlySkillRoots: [skillRoot],
      writable: true,
      fenceValid: true,
    };

    expect(gw.readSkillFile(ctx, skillRoot, 'SKILL.md')).toContain('Read me');
    expect(() => gw.readSkillFile(ctx, unapprovedRoot, 'secret.txt')).toThrow('SKILL_ROOT_NOT_APPROVED');
    expect(() => gw.readSkillFile(ctx, skillRoot, '../outside.txt')).toThrow('PATH_TRAVERSAL_BLOCKED');
    expect(() => gw.writeWorkspaceFile(ctx, join(skillRoot, 'SKILL.md'), 'tamper')).toThrow('PATH_TRAVERSAL_BLOCKED');

    const sbxRes = gw.runCommandWithTelemetry(ctx, process.execPath, [
      '-e',
      'console.log(process.env.AGENT_IDEA_SKILL_ROOTS || "")',
    ]);
    expect(sbxRes.stdout.trim()).toContain(skillRoot);
  });

  it('Windows Sandbox Adapters: bundles cross-compiled AppContainer runner and generates .wsb / Sandboxie-Plus configs', () => {
    const winExe = resolveWinAppContainerBinary();
    expect(winExe).not.toBeNull();
    expect(winExe!.endsWith('agent-idea-win-sandbox.exe')).toBe(true);

    const caps = new ToolGateway().getSandboxCapabilities();
    expect(caps.backends.some((b) => b.id === 'windows-appcontainer')).toBe(true);
    expect(caps.backends.some((b) => b.id === 'sandboxie-plus')).toBe(true);

    const wsb = generateWindowsSandboxWsb({
      projectId: 'win-app-1',
      workspaceRoot: '/tmp/win-ws',
      writable: true,
      readOnlyMounts: ['/tmp/skills/api-test'],
      allowNetwork: false,
      startupCommand: 'npm test',
    });
    expect(wsb).toContain('<Networking>Disable</Networking>');
    expect(wsb).toContain('<ReadOnly>false</ReadOnly>');
    expect(wsb).toContain('<ReadOnly>true</ReadOnly>');
    expect(wsb).toContain('<Command>npm test</Command>');

    const ini = generateSandboxieIniSection({
      projectId: 'win-app-1',
      workspaceRoot: '/tmp/win-ws',
      writable: false,
      readOnlyMounts: ['/tmp/skills/api-test'],
      allowNetwork: false,
    });
    expect(ini).toContain('[agent_idea_win_app_1]');
    expect(ini).toContain('DropAdminRights=y');
    expect(ini).toContain('BlockNetworkFiles=y');
  });

  it('QEMU/KVM Firmware Emulator Sandbox: detects architectures, pins workspace paths, and blocks RESTRICTED mode', () => {
    const caps = detectEmulatorCapabilities();
    expect(caps.architectures.map((a) => a.arch)).toEqual(['x86_64', 'aarch64', 'riscv64', 'arm']);
    expect(caps.architectures.find((a) => a.arch === 'x86_64')?.available).toBe(true);

    const wsRoot = makeTempDir('agent-idea-qemu-ws-');
    writeFileSync(join(wsRoot, 'firmware.bin'), 'ELF-stub', 'utf8');

    const built = buildQemuSandboxCommand(wsRoot, {
      arch: 'riscv64',
      biosOrFirmwarePath: 'firmware.bin',
      memoryMb: 128,
    });
    expect(built.binary).toBe('qemu-system-riscv64');
    expect(built.args).toContain('-nic');
    expect(built.args).toContain('none');
    expect(built.args).toContain('-nographic');
    expect(built.args).toContain(join(wsRoot, 'firmware.bin'));

    // Traversal outside workspace blocked
    expect(() =>
      buildQemuSandboxCommand(wsRoot, { arch: 'x86_64', kernelPath: '../evil.elf' }),
    ).toThrow('PATH_TRAVERSAL_BLOCKED');

    // RESTRICTED mode denies emulator execution
    expect(() =>
      runFirmwareInQemuSandbox(
        {
          projectId: 'proj-fw',
          role: 'executor',
          executionMode: 'RESTRICTED',
          workspaceRoot: wsRoot,
          writable: true,
          fenceValid: true,
        },
        { arch: 'x86_64', kernelPath: 'firmware.bin' },
      ),
    ).toThrow('EMULATOR_DENIED_IN_RESTRICTED_MODE');
  });

  it('ToolGateway creates nested directories for executor writes and enforces role-scoped runtime documents', () => {
    const wsRoot = makeTempDir('agent-idea-gw-docs-');
    const gw = new ToolGateway();

    const execCtx = {
      projectId: 'p1',
      role: 'executor' as const,
      executionMode: 'RESTRICTED' as const,
      workspaceRoot: wsRoot,
      writable: true,
      fenceValid: true,
    };
    const coordCtx = { ...execCtx, role: 'coordinator' as const };
    const repCtx = { ...execCtx, role: 'reporter' as const };

    // Executor can write nested source files
    gw.writeWorkspaceFile(execCtx, 'src/engine/board.js', 'export const ok = true;');
    expect(gw.readWorkspaceFile(coordCtx, 'src/engine/board.js')).toBe('export const ok = true;');

    // Coordinator & reporter still cannot write project source files (INV-07)
    expect(() => gw.writeWorkspaceFile(coordCtx, 'src/evil.js', 'x')).toThrow('WRITE_DENIED_FOR_ROLE:coordinator');
    expect(() => gw.writeWorkspaceFile(repCtx, 'src/evil.js', 'x')).toThrow('WRITE_DENIED_FOR_ROLE:reporter');

    // Role-scoped runtime docs work inside .agent-idea/docs/<allowed>/
    gw.writeRuntimeDocument(coordCtx, '.agent-idea/docs/checklists/chk-1.md', '# Checklist 1');
    gw.writeRuntimeDocument(repCtx, '.agent-idea/docs/reports/rep-1.md', '# Report 1');
    expect(gw.readWorkspaceFile(coordCtx, '.agent-idea/docs/checklists/chk-1.md')).toBe('# Checklist 1');
    expect(gw.readWorkspaceFile(coordCtx, '.agent-idea/docs/reports/rep-1.md')).toBe('# Report 1');

    // Cross-role doc write & traversal rejected
    expect(() =>
      gw.writeRuntimeDocument(coordCtx, '.agent-idea/docs/reports/forged.md', 'x'),
    ).toThrow('RUNTIME_DOC_DENIED_FOR_ROLE:coordinator');
    expect(() =>
      gw.writeRuntimeDocument(coordCtx, '.agent-idea/docs/checklists/../../../evil.js', 'x'),
    ).toThrow('RUNTIME_DOC_PATH_INVALID');
  });
});
