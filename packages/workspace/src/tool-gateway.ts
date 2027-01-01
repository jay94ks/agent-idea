import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Role } from '@agent-idea/contracts';
import { assertPathWithinRoot } from './artifact-store.js';
import { grantReference, readGuidance, readReference, type ReferenceGrant } from './read-only-reference.js';
export type { ReferenceGrant } from './read-only-reference.js';
import { type InfoPolicy, canDiscloseTo } from './information-flow.js';
import {
  type SandboxBackendPreference,
  type SandboxExecResult,
  type SystemSandboxCapabilities,
  detectSystemSandbox,
  runInSystemSandbox,
} from './sandbox.js';

export type ExecutionMode = 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';

export interface ToolGatewayContext {
  projectId?: string;
  preferredSandboxBackend?: SandboxBackendPreference;
  sandboxRootDir?: string;
  role: Role;
  executionMode: ExecutionMode;
  workspaceRoot: string;
  readOnlySkillRoots?: string[];
  readOnlyMethodologyRoots?: string[];
  writable: boolean;
  fenceValid: boolean;
  fenceReason?: string;
  allowNetwork?: boolean;
}

export class ToolGateway {
  grantReference(projectId: string, workspaceRoot: string, alias: string, path: string): ReferenceGrant {
    return grantReference(projectId, workspaceRoot, alias, path);
  }

  readGuidance(root: string, name: string): string | undefined {
    return readGuidance(root, name);
  }

  readReference(ctx: ToolGatewayContext, grant: ReferenceGrant, path = '.', offset = 0) {
    if (!ctx.fenceValid || !['conversation', 'coordinator', 'executor', 'reviewer', 'reporter'].includes(ctx.role)) {
      throw new Error('REFERENCE_ACCESS_DENIED');
    }
    return readReference(ctx.projectId, ctx.workspaceRoot, grant, path, offset);
  }

  private resolveReadablePath(ctx: ToolGatewayContext, relPath: string): string {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    return assertPathWithinRoot(ctx.workspaceRoot, relPath);
  }

  readWorkspaceFile(ctx: ToolGatewayContext, relPath: string): string {
    return readFileSync(this.resolveReadablePath(ctx, relPath), 'utf8');
  }

  /** Read a prefix without allocating or reading the rest of a large artifact. */
  readWorkspaceBytes(ctx: ToolGatewayContext, relPath: string, maxBytes: number): Buffer {
    const path = this.resolveReadablePath(ctx, relPath);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('INVALID_BYTE_LIMIT');
    const fd = openSync(path, 'r');
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) throw new Error('NOT_REGULAR_FILE');
      const bytes = Buffer.allocUnsafe(Math.min(st.size, maxBytes));
      let offset = 0;
      while (offset < bytes.length) {
        const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!count) throw new Error('ARTIFACT_TRUNCATED_DURING_READ');
        offset += count;
      }
      return bytes;
    } finally {
      closeSync(fd);
    }
  }

  readSkillFile(ctx: ToolGatewayContext, skillRootDir: string, relPath = 'SKILL.md'): string {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    const targetRoot = resolve(skillRootDir);
    const approvedRoots = (ctx.readOnlySkillRoots ?? []).map((r) => resolve(r));
    if (!approvedRoots.includes(targetRoot)) {
      throw new Error(`SKILL_ROOT_NOT_APPROVED:${targetRoot}`);
    }
    const safePath = assertPathWithinRoot(targetRoot, relPath);
    return readFileSync(safePath, 'utf8');
  }

  readMethodologyFile(
    ctx: ToolGatewayContext,
    methodologyRootDir: string,
    relPath = 'METHODOLOGY.md',
  ): string {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    const targetRoot = resolve(methodologyRootDir);
    const approvedRoots = (ctx.readOnlyMethodologyRoots ?? []).map((r) => resolve(r));
    if (!approvedRoots.includes(targetRoot)) {
      throw new Error(`METHODOLOGY_ROOT_NOT_APPROVED:${targetRoot}`);
    }
    const safePath = assertPathWithinRoot(targetRoot, relPath);
    return readFileSync(safePath, 'utf8');
  }

  private resolveWritablePath(ctx: ToolGatewayContext, relPath: string): string {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    if (ctx.role !== 'executor' || !ctx.writable) {
      throw new Error(`WRITE_DENIED_FOR_ROLE:${ctx.role}`);
    }
    return assertPathWithinRoot(ctx.workspaceRoot, relPath);
  }

  createWorkspaceAsset(ctx: ToolGatewayContext, relPath: string, bytes: Buffer): string {
    const safePath = this.resolveWritablePath(ctx, relPath);
    mkdirSync(dirname(safePath), { recursive: true });
    writeFileSync(safePath, bytes, { flag: 'wx' });
    return safePath;
  }

  writeChangedText(ctx: ToolGatewayContext, relPath: string, content: string): boolean {
    const path = this.resolveWritablePath(ctx, relPath);
    const bytes = Buffer.from(content, 'utf8');
    if (existsSync(path) && statSync(path).size === bytes.length && readFileSync(path).equals(bytes)) return false;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    return true;
  }

  deleteWorkspaceFile(ctx: ToolGatewayContext, relPath: string): boolean {
    const path = this.resolveWritablePath(ctx, relPath);
    if (!existsSync(path)) return false;
    unlinkSync(path);
    return true;
  }

  writeWorkspaceFile(ctx: ToolGatewayContext, relPath: string, content: string): string {
    const safePath = this.resolveWritablePath(ctx, relPath);
    mkdirSync(dirname(safePath), { recursive: true });
    writeFileSync(safePath, content, 'utf8');
    return safePath;
  }

  /**
   * Role-scoped runtime document write restricted strictly inside `.agent-idea/docs/`.
   * Preserves INV-07: non-executor roles cannot modify project source files.
   */
  writeRuntimeDocument(ctx: ToolGatewayContext, relDocPath: string, content: string): string {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    if (!ctx.writable) {
      throw new Error(`WRITE_DENIED_FOR_ROLE:${ctx.role}`);
    }
    const normalized = relDocPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized.startsWith('.agent-idea/docs/') || normalized.includes('..')) {
      throw new Error(`RUNTIME_DOC_PATH_INVALID:${normalized}`);
    }
    const allowedPrefixes: Record<Role, string[]> = {
      conversation: ['.agent-idea/docs/checklists/'],
      coordinator: ['.agent-idea/docs/checklists/', '.agent-idea/docs/plans/'],
      executor: ['.agent-idea/docs/handoffs/', '.agent-idea/docs/notes/'],
      reviewer: ['.agent-idea/docs/reviews/'],
      reporter: ['.agent-idea/docs/reports/'],
    };
    const prefixes = allowedPrefixes[ctx.role] ?? [];
    if (!prefixes.some((p) => normalized.startsWith(p))) {
      throw new Error(`RUNTIME_DOC_DENIED_FOR_ROLE:${ctx.role}:${normalized}`);
    }
    const safePath = assertPathWithinRoot(ctx.workspaceRoot, normalized);
    mkdirSync(dirname(safePath), { recursive: true });
    writeFileSync(safePath, content, 'utf8');
    return safePath;
  }

  getSandboxCapabilities(): SystemSandboxCapabilities {
    return detectSystemSandbox();
  }

  runCommand(ctx: ToolGatewayContext, command: string, args: string[]): string {
    return this.runCommandWithTelemetry(ctx, command, args).stdout;
  }

  runCommandWithTelemetry(
    ctx: ToolGatewayContext,
    command: string,
    args: string[],
    execExtra?: { stdin?: string; timeoutMs?: number },
  ): SandboxExecResult {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    if (ctx.executionMode === 'RESTRICTED') {
      throw new Error(`COMMAND_DENIED_IN_RESTRICTED_MODE:${command}`);
    }
    if (ctx.role !== 'executor' && ctx.role !== 'reviewer' && ctx.role !== 'reporter') {
      throw new Error(`COMMAND_DENIED_FOR_ROLE:${ctx.role}`);
    }
    // Reviewer and reporter always run with read-only sandbox even if writable was requested
    const effectiveWritable = ctx.role === 'executor' && ctx.writable;
    const clampedTimeout =
      typeof execExtra?.timeoutMs === 'number' && Number.isFinite(execExtra.timeoutMs)
        ? Math.max(1000, Math.min(60_000, Math.round(execExtra.timeoutMs)))
        : undefined;
    return runInSystemSandbox(command, args, {
      projectId: ctx.projectId,
      preferredBackend: ctx.preferredSandboxBackend,
      sandboxRootDir: ctx.sandboxRootDir,
      workspaceRoot: ctx.workspaceRoot,
      readOnlyMounts: [
        ...(ctx.readOnlySkillRoots ?? []),
        ...(ctx.readOnlyMethodologyRoots ?? []),
      ],
      writable: effectiveWritable,
      allowNetwork: ctx.allowNetwork ?? false,
      ...(execExtra?.stdin !== undefined ? { stdin: execExtra.stdin } : {}),
      ...(clampedTimeout !== undefined ? { timeoutMs: clampedTimeout } : {}),
    });
  }

  checkDisclosure(
    policy: InfoPolicy | undefined,
    recipientId: string,
    destination: string,
  ): void {
    const res = canDiscloseTo(policy, recipientId, destination);
    if (!res.allowed) {
      throw new Error(`DISCLOSURE_BLOCKED:${res.reason}`);
    }
  }
}
