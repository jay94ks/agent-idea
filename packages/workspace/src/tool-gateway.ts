import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Role } from '@agent-idea/contracts';
import { assertPathWithinRoot } from './artifact-store.js';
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
  writable: boolean;
  fenceValid: boolean;
  fenceReason?: string;
  allowNetwork?: boolean;
}

export class ToolGateway {
  readWorkspaceFile(ctx: ToolGatewayContext, relPath: string): string {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    const safePath = assertPathWithinRoot(ctx.workspaceRoot, relPath);
    return readFileSync(safePath, 'utf8');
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

  writeWorkspaceFile(ctx: ToolGatewayContext, relPath: string, content: string): string {
    if (!ctx.fenceValid) {
      throw new Error(`FENCE_DENIED:${ctx.fenceReason ?? 'INVALID'}`);
    }
    if (ctx.role !== 'executor' || !ctx.writable) {
      throw new Error(`WRITE_DENIED_FOR_ROLE:${ctx.role}`);
    }
    const safePath = assertPathWithinRoot(ctx.workspaceRoot, relPath);
    writeFileSync(safePath, content, 'utf8');
    return safePath;
  }

  getSandboxCapabilities(): SystemSandboxCapabilities {
    return detectSystemSandbox();
  }

  runCommand(ctx: ToolGatewayContext, command: string, args: string[]): string {
    return this.runCommandWithTelemetry(ctx, command, args).stdout;
  }

  runCommandWithTelemetry(ctx: ToolGatewayContext, command: string, args: string[]): SandboxExecResult {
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
    return runInSystemSandbox(command, args, {
      projectId: ctx.projectId,
      preferredBackend: ctx.preferredSandboxBackend,
      sandboxRootDir: ctx.sandboxRootDir,
      workspaceRoot: ctx.workspaceRoot,
      readOnlyMounts: ctx.readOnlySkillRoots,
      writable: effectiveWritable,
      allowNetwork: ctx.allowNetwork ?? false,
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
