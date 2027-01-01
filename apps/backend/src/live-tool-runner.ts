import { existsSync, readdirSync } from 'node:fs';
import type { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import type { Clock } from '@agent-idea/contracts';
import type { ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { type ExecutionMode, ToolGateway } from '@agent-idea/workspace';

export interface LiveToolRunnerContext {
  projectId: string;
  workspaceRoot: string;
  effectiveMode: ExecutionMode;
  runtime: ProjectRuntime;
  registry: CapabilityRegistry;
  skillManager: SkillManager;
  clock: Clock;
}

export interface LiveToolCallResult {
  ok: boolean;
  output: string;
  summary: string;
}

/**
 * Executes a single OpenAI tool call inside the project's ToolGateway and capability boundaries.
 */
export async function executeLiveToolCall(
  ctx: LiveToolRunnerContext,
  call: ToolCallItem,
): Promise<LiveToolCallResult> {
  const args = (call.parsedArguments ?? {}) as Record<string, unknown>;
  const gw = new ToolGateway();
  const skillRoots = ctx.skillManager.getApprovedSkillRoots(ctx.projectId);

  try {
    if (call.name === 'capabilities.list') {
      const list = ctx.registry.list(ctx.projectId);
      return { ok: true, output: JSON.stringify(list), summary: `Listed ${list.length} capabilities` };
    }
    if (call.name === 'capabilities.describe') {
      const desc = ctx.registry.describe(String(args.id ?? ''), ctx.projectId);
      return {
        ok: Boolean(desc),
        output: JSON.stringify(desc ?? { error: 'NOT_FOUND' }),
        summary: `Described capability ${String(args.id ?? '')}`,
      };
    }
    if (call.name === 'skills.read') {
      const content = ctx.skillManager.readSkillDocument(
        String(args.skillId ?? ''),
        typeof args.relPath === 'string' ? args.relPath : 'SKILL.md',
      );
      return { ok: true, output: content, summary: `Read skill ${String(args.skillId ?? '')}` };
    }
    if (call.name === 'intake.propose') {
      const chkId = `chk-${ctx.clock.now()}`;
      const summary = JSON.stringify(args.proposal ?? {}).slice(0, 120);
      await ctx.runtime.commitDurableMutation(`intake-${chkId}`, chkId, 'CHECKLIST_ADDED', 'conversation', {
        id: chkId,
        subject: summary,
        generation: 1,
        state: 'ACTIVE',
      });
      return {
        ok: true,
        output: JSON.stringify({ admitted: true, checklistId: chkId }),
        summary: `Admitted checklist ${chkId}`,
      };
    }
    if (call.name === 'builtin.file_search') {
      const entries = existsSync(ctx.workspaceRoot) ? readdirSync(ctx.workspaceRoot) : [];
      return {
        ok: true,
        output: JSON.stringify({ workspaceRoot: ctx.workspaceRoot, entries }),
        summary: `Listed ${entries.length} workspace entries`,
      };
    }
    if (call.name === 'workspace.read') {
      const text = gw.readWorkspaceFile(
        {
          projectId: ctx.projectId,
          role: 'executor',
          executionMode: ctx.effectiveMode,
          workspaceRoot: ctx.workspaceRoot,
          readOnlySkillRoots: skillRoots,
          writable: false,
          fenceValid: true,
        },
        String(args.path ?? ''),
      );
      return { ok: true, output: text, summary: `Read ${String(args.path ?? '')}` };
    }
    if (call.name === 'workspace.write') {
      const written = gw.writeWorkspaceFile(
        {
          projectId: ctx.projectId,
          role: 'executor',
          executionMode: ctx.effectiveMode,
          workspaceRoot: ctx.workspaceRoot,
          readOnlySkillRoots: skillRoots,
          writable: true,
          fenceValid: true,
        },
        String(args.path ?? ''),
        String(args.content ?? ''),
      );
      return { ok: true, output: JSON.stringify({ written }), summary: `Wrote ${String(args.path ?? '')}` };
    }
    return {
      ok: false,
      output: JSON.stringify({ error: `UNHANDLED_TOOL:${call.name}` }),
      summary: `Unhandled tool ${call.name}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'TOOL_EXEC_ERROR';
    return { ok: false, output: JSON.stringify({ error: msg }), summary: `Tool error: ${msg}` };
  }
}
