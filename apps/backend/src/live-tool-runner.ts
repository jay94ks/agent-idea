import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { CapabilityRegistry, MethodologyManager, SkillManager } from '@agent-idea/capabilities';
import type { Clock, Role } from '@agent-idea/contracts';
import type { ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import {
  type ExecutionMode,
  type SandboxBackendPreference,
  ToolGateway,
  assertPathWithinRoot,
  runFirmwareInQemuSandbox,
} from '@agent-idea/workspace';
import {
  type ArtifactVerifyCheck,
  type BrowserVerifyAssertion,
  type CliVerifyCheck,
  type DeliverableVerificationResult,
  type EmulatorVerifyCheck,
  type HostBrowserVerifyFn,
  type InteractiveUiWidget,
  type ServiceVerifyCheck,
  type VerificationProfileKind,
  discoverDeliverables,
  normalizeInteractiveWidget,
  verifyDeliverable,
} from './deliverable-verifier.js';

export interface SessionSummaryRef {
  sessionId: string;
  role: Role;
  state: string;
  archived?: boolean;
}

export interface LiveToolRunnerContext {
  projectId: string;
  sessionId: string;
  role: Role;
  workspaceRoot: string;
  effectiveMode: ExecutionMode;
  sandboxBackend?: SandboxBackendPreference;
  sandboxAllowNetwork?: boolean;
  sandboxRootDir?: string;
  openAiApiKey?: string;
  runtime: ProjectRuntime;
  registry: CapabilityRegistry;
  skillManager: SkillManager;
  methodologyManager?: MethodologyManager;
  listEnabledMethodologies?: () => Array<{
    id: string;
    title: string;
    description: string;
    scope: string;
    tags: string[];
    recommendedRoles: string[];
    revision: string;
    files: Array<{ relPath: string; kind: string }>;
    links: Array<{ fromPath: string; label: string; toPath: string; exists: boolean }>;
  }>;
  clock: Clock;
  listSessions?: () => SessionSummaryRef[];
  onSessionMessage?: (fromSessionId: string, toSessionId: string, kind: string, payload: unknown) => void;
  onChecklistChanged?: (checklistId: string, generation: number, subject: string) => void;
  onMemoryRecall?: (query: string) => unknown[];
  onPlanProposed?: (milestones: Array<{ id: string; title: string; description: string; checklistIds: string[] }>) => void;
  onReviewVerdict?: (verdict: { verdict: string; summary: string; findings?: unknown[] }) => void;
  onReportSubmitted?: (report: { kind: string; summary: string; checklistIds?: string[]; verdict?: string }) => void;
  onUiWidget?: (widget: InteractiveUiWidget) => void;
  onDeliverableVerified?: (result: DeliverableVerificationResult) => void;
  onStateChanged?: (reason: string) => void;
  hostBrowserVerify?: HostBrowserVerifyFn;
}

export interface LiveToolCallResult {
  ok: boolean;
  output: string;
  summary: string;
}

function normalizeDocRelPath(docRef: string): string {
  const cleaned = docRef.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.agent-idea\/docs\//, '');
  return `.agent-idea/docs/${cleaned.endsWith('.md') ? cleaned : `${cleaned}.md`}`;
}

function listFilesRecursive(dir: string, baseDir: string, out: string[], limit = 120): void {
  if (!existsSync(dir) || out.length >= limit) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (out.length >= limit) break;
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    const rel = full.slice(baseDir.length + 1).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      listFilesRecursive(full, baseDir, out, limit);
    } else {
      out.push(rel);
    }
  }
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
  const methodologyRoots = ctx.methodologyManager
    ? ctx.methodologyManager.getApprovedMethodologyRoots(ctx.projectId)
    : [];
  const readGrant = {
    projectId: ctx.projectId,
    preferredSandboxBackend: ctx.sandboxBackend ?? 'auto',
    sandboxRootDir: ctx.sandboxRootDir,
    allowNetwork: ctx.sandboxAllowNetwork ?? false,
    role: ctx.role,
    executionMode: ctx.effectiveMode,
    workspaceRoot: ctx.workspaceRoot,
    readOnlySkillRoots: skillRoots,
    readOnlyMethodologyRoots: methodologyRoots,
    writable: false,
    fenceValid: true,
  };
  const writeGrant = {
    ...readGrant,
    writable: true,
  };

  try {
    if (call.name === 'capabilities.list') {
      const filter = typeof args.filter === 'string' ? args.filter.trim().toLowerCase() : '';
      const all = ctx.registry.list(ctx.projectId);
      const tokens = filter
        ? filter.split(/[\s,;|/]+/).map((t) => t.replace(/[^a-z0-9_.:-]/g, '')).filter((t) => t.length >= 2)
        : [];
      const list = tokens.length === 0
        ? all
        : all.filter((c) => {
            const hay = `${c.id} ${c.name} ${c.description} ${c.kind}`.toLowerCase();
            return tokens.some((tok) => hay.includes(tok));
          });
      return {
        ok: true,
        output: JSON.stringify(
          list.length > 0 || tokens.length === 0
            ? list
            : { matches: [], filter, availableIds: all.map((c) => c.id) },
        ),
        summary: `Listed ${list.length} capabilities`,
      };
    }

    if (call.name === 'capabilities.search') {
      const q = String(args.query ?? '').trim().toLowerCase();
      const all = ctx.registry.list(ctx.projectId);
      const tokens = q
        .split(/[\s,;|/]+/)
        .map((t) => t.replace(/[^a-z0-9_.:-]/g, ''))
        .filter((t) => t.length >= 2);
      const matches = tokens.length === 0
        ? all
        : all.filter((c) => {
            const hay = `${c.id} ${c.name} ${c.description} ${c.kind}`.toLowerCase();
            return tokens.some((tok) => hay.includes(tok));
          });
      return {
        ok: true,
        output: JSON.stringify(
          matches.length > 0 || tokens.length === 0
            ? matches
            : { matches: [], query: q, availableIds: all.map((c) => c.id) },
        ),
        summary: `Found ${matches.length} capabilities for "${q}"`,
      };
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
      const skillId = String(args.skillId ?? '');
      const relPath = typeof args.relPath === 'string' && args.relPath.trim() ? args.relPath.trim() : 'SKILL.md';
      const pkg = ctx.skillManager.listSkills(ctx.projectId).find((s) => s.id === skillId);
      const content = pkg
        ? gw.readSkillFile(readGrant, pkg.rootDir, relPath)
        : ctx.skillManager.readSkillDocument(skillId, relPath);
      return { ok: true, output: content, summary: `Read skill ${skillId} (${relPath})` };
    }

    if (call.name === 'methodology.list') {
      const tag = typeof args.tag === 'string' ? args.tag.trim().toLowerCase() : '';
      const all = ctx.listEnabledMethodologies
        ? ctx.listEnabledMethodologies()
        : ctx.methodologyManager
          ? ctx.methodologyManager.listMethodologies(ctx.projectId)
          : [];
      const filtered = all.filter((m) => !tag || m.tags.some((t) => t.toLowerCase().includes(tag)));
      return {
        ok: true,
        output: JSON.stringify(
          filtered.map((m) => ({
            id: m.id,
            title: m.title,
            description: m.description,
            scope: m.scope,
            tags: m.tags,
            recommendedRoles: m.recommendedRoles,
            revision: m.revision,
            files: m.files.map((f) => ({ relPath: f.relPath, kind: f.kind })),
            links: m.links,
          })),
        ),
        summary: `Listed ${filtered.length} methodolog(ies)`,
      };
    }

    if (call.name === 'methodology.read') {
      if (!ctx.methodologyManager) {
        return {
          ok: false,
          output: JSON.stringify({ error: 'METHODOLOGY_MANAGER_UNAVAILABLE' }),
          summary: 'Methodology manager unavailable',
        };
      }
      const methodologyId = String(args.methodologyId ?? '').trim();
      const relPath = typeof args.relPath === 'string' && args.relPath.trim() ? args.relPath.trim() : 'METHODOLOGY.md';
      if (ctx.listEnabledMethodologies) {
        const enabled = ctx.listEnabledMethodologies();
        if (!enabled.some((m) => m.id === methodologyId)) {
          return {
            ok: false,
            output: JSON.stringify({
              error: 'METHODOLOGY_DISABLED_OR_NOT_FOUND',
              requested: methodologyId,
              available: enabled.map((m) => m.id),
            }),
            summary: `Methodology unavailable: ${methodologyId}`,
          };
        }
      }
      const pkg = ctx.methodologyManager.resolvePackage(methodologyId, ctx.projectId);
      if (!pkg) {
        return {
          ok: false,
          output: JSON.stringify({ error: `METHODOLOGY_NOT_FOUND:${methodologyId}` }),
          summary: `Methodology not found: ${methodologyId}`,
        };
      }
      // Enforce read-only filesystem mediation through ToolGateway
      const content = gw.readMethodologyFile(readGrant, pkg.rootDir, relPath);
      const docMeta = ctx.methodologyManager.readDocument(methodologyId, relPath, ctx.projectId);
      return {
        ok: true,
        output: JSON.stringify({ ...docMeta, content }),
        summary: `Read ${methodologyId}/${docMeta.relPath} (${docMeta.outboundLinks.length} link(s))`,
      };
    }

    if (call.name === 'intake.propose') {
      const proposal = (args.proposal ?? {}) as Record<string, unknown>;
      const rawClauses = Array.isArray(proposal.clauses)
        ? proposal.clauses
        : Array.isArray(proposal.acceptedGroups)
          ? proposal.acceptedGroups
          : Array.isArray(proposal.items)
            ? proposal.items
            : null;
      const committedIds: string[] = [];

      const revisedIds: string[] = [];

      const upsertOrReviseChecklist = async (
        subj: string,
        idx: number,
        existingId?: string,
        action?: string,
      ) => {
        const existing = existingId ? ctx.runtime.getState().checklists[existingId] : undefined;
        const normalizedAction = (action ?? '').toUpperCase();
        if (
          existing &&
          (normalizedAction === 'CANCEL' || normalizedAction === 'SUPERSEDE' || normalizedAction === 'ARCHIVE')
        ) {
          const nextState = normalizedAction === 'ARCHIVE' ? 'ARCHIVED' : 'CANCELLED';
          await ctx.runtime.commitDurableMutation(
            `retire-${existing.id}-${nextState.toLowerCase()}-${ctx.clock.now()}`,
            existing.id,
            'CHECKLIST_COMMITTED',
            'conversation',
            {
              checklist: {
                ...existing,
                state: nextState,
              },
            },
          );
          ctx.onChecklistChanged?.(existing.id, existing.generation, existing.subject);
          revisedIds.push(existing.id);
          return;
        }
        if (existing && (normalizedAction === 'REVISE' || existingId)) {
          const nextGen = existing.generation + 1;
          const nextState =
            existing.state === 'DONE' || existing.state === 'VERIFY' || existing.state === 'EXEC'
              ? 'REFORM'
              : existing.state;
          await ctx.runtime.commitDurableMutation(
            `revise-${existing.id}-g${nextGen}-${ctx.clock.now()}`,
            existing.id,
            'CHECKLIST_GENERATION_BUMPED',
            'conversation',
            {
              checklistId: existing.id,
              generation: nextGen,
              state: nextState,
            },
          );
          if (subj && subj !== existing.subject) {
            await ctx.runtime.commitDurableMutation(
              `subj-${existing.id}-g${nextGen}-${ctx.clock.now()}`,
              existing.id,
              'CHECKLIST_COMMITTED',
              'conversation',
              {
                checklist: {
                  ...existing,
                  subject: subj,
                  generation: nextGen,
                  state: nextState,
                },
              },
            );
          }
          ctx.onChecklistChanged?.(existing.id, nextGen, subj || existing.subject);
          revisedIds.push(existing.id);
          return;
        }
        const chkId = `chk-${ctx.clock.now()}-${idx}`;
        const docRef = `.agent-idea/docs/checklists/${chkId}.md`;
        await ctx.runtime.commitDurableMutation(`intake-${chkId}`, chkId, 'CHECKLIST_COMMITTED', 'conversation', {
          checklist: {
            id: chkId,
            subject: subj,
            reasonId: `prompt-${ctx.clock.now()}`,
            generation: 1,
            state: 'NEW',
            activeDocumentRef: docRef,
          },
        });
        try {
          gw.writeRuntimeDocument(
            writeGrant,
            docRef,
            `# Checklist ${chkId}\n\n- **Subject:** ${subj}\n- **State:** NEW\n- **Generation:** 1\n\n## Intake Notes\nAutomatically registered by Front Desk intake.\n`,
          );
        } catch {
          // Non-fatal if workspace root is not yet writable
        }
        ctx.onChecklistChanged?.(chkId, 1, subj);
        committedIds.push(chkId);
      };

      const extractClauseSubject = (obj: Record<string, unknown>, isRevision: boolean): string => {
        const directKeys = ['text', 'subject', 'title', 'summary', 'description', 'goal'] as const;
        for (const k of directKeys) {
          const val = obj[k];
          if (typeof val === 'string') {
            const trimmed = val.trim();
            if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
              return trimmed.slice(0, 120);
            }
          }
        }
        for (const nestedKey of ['change', 'delta', 'update'] as const) {
          const nested = obj[nestedKey];
          if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
            const sub = extractClauseSubject(nested as Record<string, unknown>, true);
            if (sub) return sub;
          }
        }
        return isRevision ? '' : 'Checklist item';
      };

      if (rawClauses && rawClauses.length > 0) {
        for (let i = 0; i < rawClauses.length; i++) {
          const item = (rawClauses[i] ?? {}) as Record<string, unknown>;
          const targetId =
            typeof item.checklistId === 'string'
              ? item.checklistId
              : typeof item.existingChecklistId === 'string'
                ? item.existingChecklistId
                : typeof item.targetChecklistId === 'string'
                  ? item.targetChecklistId
                  : typeof item.id === 'string' && item.id.startsWith('chk-')
                    ? item.id
                    : undefined;
          const action = typeof item.action === 'string' ? item.action.toUpperCase() : undefined;
          const subj = extractClauseSubject(item, Boolean(targetId && action === 'REVISE'));
          await upsertOrReviseChecklist(subj, i + 1, targetId, action);
        }
      } else {
        const targetId = typeof proposal.checklistId === 'string' ? proposal.checklistId : undefined;
        const action = typeof proposal.action === 'string' ? proposal.action.toUpperCase() : undefined;
        const subj = extractClauseSubject(proposal, Boolean(targetId && action === 'REVISE'));
        await upsertOrReviseChecklist(subj, 1, targetId, action);
      }

      ctx.onStateChanged?.('CHECKLIST_UPDATED');
      return {
        ok: true,
        output: JSON.stringify({ admitted: true, checklistIds: committedIds, revisedChecklistIds: revisedIds }),
        summary: `Committed ${committedIds.length}, revised ${revisedIds.length} checklist item(s)`,
      };
    }

    if (call.name === 'documents.write') {
      const relPath = normalizeDocRelPath(String(args.docRef ?? `doc-${ctx.clock.now()}.md`));
      const content = String(args.content ?? '');
      const written = gw.writeRuntimeDocument(writeGrant, relPath, content);
      const checklistId = typeof args.checklistId === 'string' ? args.checklistId : undefined;
      if (checklistId) {
        const existing = ctx.runtime.getState().checklists[checklistId];
        if (existing) {
          await ctx.runtime.commitDurableMutation(
            `doc-${checklistId}-${ctx.clock.now()}`,
            checklistId,
            'CHECKLIST_COMMITTED',
            ctx.role,
            {
              checklist: {
                ...existing,
                state: existing.state === 'NEW' ? 'DOC' : existing.state,
                activeDocumentRef: relPath,
              },
            },
          );
        }
      }
      return {
        ok: true,
        output: JSON.stringify({ docRef: relPath, written, checklistId }),
        summary: `Wrote document ${relPath}`,
      };
    }

    const listProjectDocuments = (prefix?: string): string[] => {
      const results: string[] = [];
      const docsRoot = join(ctx.workspaceRoot, '.agent-idea', 'docs');
      const walk = (dir: string) => {
        if (!existsSync(dir)) return;
        for (const ent of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, ent.name);
          if (ent.isDirectory()) walk(full);
          else results.push(relative(ctx.workspaceRoot, full).replace(/\\/g, '/'));
        }
      };
      walk(docsRoot);
      if (existsSync(ctx.workspaceRoot)) {
        for (const ent of readdirSync(ctx.workspaceRoot, { withFileTypes: true })) {
          if (ent.isFile() && (/^README/i.test(ent.name) || /^HANDOFF/i.test(ent.name))) {
            results.push(ent.name);
          }
        }
      }
      const normPrefix = (prefix ?? '').trim().toLowerCase();
      return results
        .filter((p) => (!normPrefix ? true : p.toLowerCase().includes(normPrefix)))
        .sort();
    };

    if (call.name === 'documents.list') {
      const docs = listProjectDocuments(typeof args.prefix === 'string' ? args.prefix : undefined);
      return {
        ok: true,
        output: JSON.stringify({ documents: docs }),
        summary: `Listed ${docs.length} document(s)`,
      };
    }

    if (call.name === 'documents.read') {
      const rawRef = String(args.docRef ?? '').trim();
      const base = basename(rawRef);
      const candidates = [
        rawRef,
        normalizeDocRelPath(rawRef),
        `.agent-idea/docs/checklists/${base}`,
        `.agent-idea/docs/handoffs/${base}`,
        `.agent-idea/docs/reports/${base}`,
        base,
      ].filter((c, i, arr) => c && arr.indexOf(c) === i);
      const hit = candidates.find((c) => existsSync(join(ctx.workspaceRoot, c)));
      if (!hit) {
        const availableDocuments = listProjectDocuments();
        return {
          ok: false,
          output: JSON.stringify({
            error: 'DOCUMENT_NOT_FOUND',
            requested: rawRef,
            availableDocuments,
          }),
          summary: `Document not found: ${rawRef} (${availableDocuments.length} available)`,
        };
      }
      const text = gw.readWorkspaceFile(readGrant, hit);
      return { ok: true, output: text, summary: `Read document ${hit}` };
    }

    if (call.name === 'plan.propose') {
      const proposal = (args.proposal ?? {}) as Record<string, unknown>;
      const rawMilestones = Array.isArray(proposal.milestones)
        ? proposal.milestones
        : Array.isArray(proposal.items)
          ? proposal.items
          : [proposal];
      const planned: Array<{ id: string; title: string; description: string; checklistIds: string[] }> = [];
      const proposedIds = new Set<string>();
      const touchedChecklistIds = new Set<string>();
      for (let i = 0; i < rawMilestones.length; i++) {
        const m = (rawMilestones[i] ?? {}) as Record<string, unknown>;
        const msId = String(m.id ?? `ms-${ctx.clock.now()}-${i + 1}`);
        proposedIds.add(msId);
        const title = String(m.title ?? m.name ?? m.goal ?? `Milestone ${i + 1}`).slice(0, 100);
        const description = String(m.description ?? m.scope ?? m.summary ?? title);
        const checklistIds = Array.isArray(m.checklistIds)
          ? m.checklistIds.map(String)
          : Object.keys(ctx.runtime.getState().checklists);
        const targetChecklistGenerations: Record<string, number> = {};
        for (const cid of checklistIds) {
          touchedChecklistIds.add(cid);
          targetChecklistGenerations[cid] = ctx.runtime.getState().checklists[cid]?.generation ?? 1;
        }
        const dependencyIds = Array.isArray(m.dependencyIds) ? m.dependencyIds.map(String) : [];
        const acceptanceCriteria = Array.isArray(m.acceptanceCriteria) ? m.acceptanceCriteria.map(String) : [];
        const assignedModel =
          typeof m.assignedModel === 'string' && m.assignedModel.trim() ? m.assignedModel.trim() : undefined;
        const modelSelectionRationale =
          typeof m.modelSelectionRationale === 'string' && m.modelSelectionRationale.trim()
            ? m.modelSelectionRationale.trim().slice(0, 280)
            : undefined;
        const rawSandbox =
          m.sandboxProfile && typeof m.sandboxProfile === 'object'
            ? (m.sandboxProfile as Record<string, unknown>)
            : undefined;
        const sandboxProfile = rawSandbox
          ? {
              backend: typeof rawSandbox.backend === 'string' ? rawSandbox.backend : undefined,
              allowNetwork:
                typeof rawSandbox.allowNetwork === 'boolean' ? rawSandbox.allowNetwork : undefined,
              blastRadiusNote:
                typeof rawSandbox.blastRadiusNote === 'string'
                  ? rawSandbox.blastRadiusNote.slice(0, 200)
                  : undefined,
            }
          : undefined;
        await ctx.runtime.commitDurableMutation(`plan-${msId}`, msId, 'MILESTONE_UPSERTED', 'coordinator', {
          milestone: {
            id: msId,
            revision: 1,
            state: 'PLANNED',
            targetChecklistGenerations,
            dependencyIds,
            ownerCoordinatorId: ctx.sessionId,
            ownershipEpoch: 1,
            workGroupId: 'wg-main',
            title,
            description,
            acceptanceCriteria,
            ...(assignedModel ? { assignedModel } : {}),
            ...(modelSelectionRationale ? { modelSelectionRationale } : {}),
            ...(sandboxProfile ? { sandboxProfile } : {}),
          },
        });
        for (const cid of checklistIds) {
          const chk = ctx.runtime.getState().checklists[cid];
          if (chk && chk.state === 'NEW') {
            await ctx.runtime.commitDurableMutation(`chk-doc-${cid}-${ctx.clock.now()}`, cid, 'CHECKLIST_COMMITTED', 'coordinator', {
              checklist: { ...chk, state: 'DOC' },
            });
          }
        }
        planned.push({ id: msId, title, description, checklistIds });
      }
      // Automatically supersede obsolete non-terminal milestones replaced by this new plan
      for (const existingMs of Object.values(ctx.runtime.getState().milestones)) {
        if (proposedIds.has(existingMs.id)) continue;
        if (existingMs.state === 'SUCCEEDED' || existingMs.state === 'SUPERSEDED' || existingMs.state === 'CANCELLED') {
          continue;
        }
        const genKeys = Object.keys(existingMs.targetChecklistGenerations ?? {});
        const overlaps = genKeys.length === 0 || genKeys.some((k) => touchedChecklistIds.has(k));
        if (overlaps) {
          await ctx.runtime.commitDurableMutation(
            `sup-${existingMs.id}-${ctx.clock.now()}`,
            existingMs.id,
            'MILESTONE_UPSERTED',
            'coordinator',
            { milestone: { ...existingMs, state: 'SUPERSEDED' } },
          );
        }
      }
      ctx.onPlanProposed?.(planned);
      ctx.onStateChanged?.('MILESTONE_PLANNED');
      return {
        ok: true,
        output: JSON.stringify({ accepted: true, milestones: planned }),
        summary: `Planned ${planned.length} milestone(s)`,
      };
    }

    if (call.name === 'artifacts.lookup' || call.name === 'builtin.file_search') {
      const files: string[] = [];
      listFilesRecursive(ctx.workspaceRoot, ctx.workspaceRoot, files, 150);
      const prefix = typeof args.prefix === 'string' ? args.prefix : typeof args.pathPrefix === 'string' ? args.pathPrefix : '';
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const scoped = files.filter((f) => !prefix || f.startsWith(prefix));
      const tokens = query
        ? query.split(/[\s,;|/]+/).map((t) => t.replace(/^['"]|['"]$/g, '')).filter((t) => t.length >= 2)
        : [];
      let filtered = scoped;
      let fallbackToAll = false;
      if (tokens.length > 0) {
        const scored = scoped
          .map((f) => {
            const low = f.toLowerCase();
            const hits = tokens.filter((tok) => low.includes(tok)).length;
            return { f, hits };
          })
          .filter((x) => x.hits > 0)
          .sort((a, b) => b.hits - a.hits || a.f.localeCompare(b.f));
        if (scored.length > 0) {
          filtered = scored.map((x) => x.f);
        } else {
          // Never leave an agent falsely believing an existing workspace is empty
          filtered = scoped.slice(0, 60);
          fallbackToAll = true;
        }
      }
      return {
        ok: true,
        output: JSON.stringify({
          workspaceRoot: ctx.workspaceRoot,
          files: filtered,
          ...(fallbackToAll
            ? { note: `No filename token matched "${query}"; returning available workspace files instead.` }
            : {}),
        }),
        summary: fallbackToAll
          ? `No exact match; listed ${filtered.length} workspace file(s)`
          : `Found ${filtered.length} workspace file(s)`,
      };
    }

    if (call.name === 'workspace.read') {
      const text = gw.readWorkspaceFile(readGrant, String(args.path ?? ''));
      return { ok: true, output: text, summary: `Read ${String(args.path ?? '')}` };
    }

    if (call.name === 'workspace.write') {
      const written = gw.writeWorkspaceFile(writeGrant, String(args.path ?? ''), String(args.content ?? ''));
      return { ok: true, output: JSON.stringify({ written }), summary: `Wrote ${String(args.path ?? '')}` };
    }

    if (call.name === 'ui.render_widget') {
      const rawWidget = (args.widget && typeof args.widget === 'object'
        ? (args.widget as Record<string, unknown>)
        : args) as Record<string, unknown>;
      const widget = normalizeInteractiveWidget(rawWidget, `w-${ctx.clock.now()}-${Math.random().toString(36).slice(2, 6)}`);
      ctx.onUiWidget?.(widget);
      return {
        ok: true,
        output: JSON.stringify({ rendered: true, widgetId: widget.id, kind: widget.kind, title: widget.title }),
        summary: `Rendered ${widget.kind} widget: ${widget.title}`,
      };
    }

    if (call.name === 'deliverable.inspect') {
      const discovery = discoverDeliverables(ctx.workspaceRoot, {
        executionMode: ctx.effectiveMode,
        sandboxBackend: ctx.sandboxBackend,
        allowNetwork: ctx.sandboxAllowNetwork ?? false,
        browserVerifyAvailable: Boolean(ctx.hostBrowserVerify),
      });
      return {
        ok: true,
        output: JSON.stringify(discovery),
        summary: `Profile=${discovery.primaryProfile} (${discovery.targets.length} target(s), ${discovery.testFiles.length} test file(s))`,
      };
    }

    if (call.name === 'deliverable.verify') {
      const result = await verifyDeliverable(
        gw,
        ctx.workspaceRoot,
        {
          profile: typeof args.profile === 'string' ? (args.profile as VerificationProfileKind) : undefined,
          entryPath: typeof args.entryPath === 'string' ? args.entryPath : undefined,
          buildCommand: typeof args.buildCommand === 'string' ? args.buildCommand : undefined,
          lintCommand: typeof args.lintCommand === 'string' ? args.lintCommand : undefined,
          testCommand: typeof args.testCommand === 'string' ? args.testCommand : undefined,
          runTests: typeof args.runTests === 'boolean' ? args.runTests : true,
          captureScreenshot: typeof args.captureScreenshot === 'boolean' ? args.captureScreenshot : true,
          assertions: Array.isArray(args.assertions) ? (args.assertions as BrowserVerifyAssertion[]) : undefined,
          artifactChecks: Array.isArray(args.artifactChecks) ? (args.artifactChecks as ArtifactVerifyCheck[]) : undefined,
          cliChecks: Array.isArray(args.cliChecks) ? (args.cliChecks as CliVerifyCheck[]) : undefined,
          serviceCheck: args.serviceCheck && typeof args.serviceCheck === 'object' ? (args.serviceCheck as ServiceVerifyCheck) : undefined,
          emulatorCheck: args.emulatorCheck && typeof args.emulatorCheck === 'object' ? (args.emulatorCheck as EmulatorVerifyCheck) : undefined,
          timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
        },
        {
          effectiveMode: ctx.effectiveMode,
          readGrant,
          writeGrant,
          now: ctx.clock.now(),
          hostBrowserVerify: ctx.hostBrowserVerify,
        },
      );
      ctx.onDeliverableVerified?.(result);
      return {
        ok: result.overallStatus !== 'FAIL',
        output: JSON.stringify({
          ...result,
          // Keep raw PNG data out of model tool output context
          screenshotDataUrl: result.screenshotPath ? `[saved to ${result.screenshotPath}]` : undefined,
        }),
        summary: `Deliverable verify ${result.overallStatus} [${result.profile ?? 'auto'}]${result.entryPath ? ` (${result.entryPath})` : ''}`,
      };
    }

    if (call.name === 'execution.checkpoint') {
      const summary = String(args.summary ?? 'Checkpoint recorded');
      return {
        ok: true,
        output: JSON.stringify({ checkpointed: true, summary, touchedFiles: args.touchedFiles ?? [], handoffRef: args.handoffRef }),
        summary: `Checkpoint: ${summary.slice(0, 60)}`,
      };
    }

    if (call.name === 'memory.recall') {
      const q = String(args.query ?? '');
      const entries = ctx.onMemoryRecall?.(q) ?? [];
      return {
        ok: true,
        output: JSON.stringify({ query: q, entries }),
        summary: `Recalled ${entries.length} memory entry(s)`,
      };
    }

    if (call.name === 'sessions.list_relevant') {
      const list = ctx.listSessions?.() ?? [];
      return { ok: true, output: JSON.stringify({ sessions: list }), summary: `Listed ${list.length} session(s)` };
    }

    if (call.name === 'sessions.send') {
      const to = String(args.to ?? '');
      const kind = String(args.kind ?? 'MESSAGE');
      ctx.onSessionMessage?.(ctx.sessionId, to, kind, args.payload ?? {});
      return { ok: true, output: JSON.stringify({ delivered: true, to, kind }), summary: `Sent ${kind} to ${to}` };
    }

    if (call.name === 'review.submit_verdict') {
      const v = (args.verdict ?? args) as Record<string, unknown>;
      const verdictStr = String(v.verdict ?? v.status ?? 'PASS').toUpperCase();
      const summary = String(v.summary ?? v.reason ?? 'Review completed');
      const findings = Array.isArray(v.findings) ? v.findings : [];
      ctx.onReviewVerdict?.({ verdict: verdictStr, summary, findings });
      return {
        ok: true,
        output: JSON.stringify({ recorded: true, verdict: verdictStr, summary }),
        summary: `Submitted verdict ${verdictStr}`,
      };
    }

    if (call.name === 'report.submit') {
      const r = (args.report ?? args) as Record<string, unknown>;
      const kind = String(r.kind ?? 'FINAL').toUpperCase();
      const summary = String(r.summary ?? r.text ?? r.message ?? 'Report submitted');
      const checklistIds = Array.isArray(r.checklistIds)
        ? r.checklistIds.map(String)
        : Object.keys(ctx.runtime.getState().checklists);
      const verdict = typeof r.verdict === 'string' ? r.verdict.toUpperCase() : 'PASS';
      if (kind === 'FINAL' && verdict === 'PASS') {
        for (const cid of checklistIds) {
          const existing = ctx.runtime.getState().checklists[cid];
          if (existing && existing.state !== 'DONE') {
            await ctx.runtime.commitDurableMutation(`done-${cid}-${ctx.clock.now()}`, cid, 'CHECKLIST_COMMITTED', 'controller', {
              checklist: { ...existing, state: 'DONE' },
            });
          }
        }
        for (const ms of Object.values(ctx.runtime.getState().milestones)) {
          if (ms.state !== 'SUCCEEDED') {
            await ctx.runtime.commitDurableMutation(`ms-done-${ms.id}-${ctx.clock.now()}`, ms.id, 'MILESTONE_UPSERTED', 'controller', {
              milestone: { ...ms, state: 'SUCCEEDED' },
            });
          }
        }
      }
      ctx.onReportSubmitted?.({ kind, summary, checklistIds, verdict });
      ctx.onStateChanged?.('REPORT_SUBMITTED');
      return {
        ok: true,
        output: JSON.stringify({ published: true, kind, verdict, checklistIds }),
        summary: `Published ${kind} report (${verdict})`,
      };
    }

    if (call.name === 'builtin.workspace_exec') {
      if (ctx.effectiveMode !== 'TRUSTED_HOST_EXECUTION') {
        return {
          ok: false,
          output: JSON.stringify({
            error: 'EXECUTION_MODE_RESTRICTED',
            message: 'Execution mode is RESTRICTED. Enable TRUSTED_HOST_EXECUTION in Project Settings to run shell commands.',
          }),
          summary: 'Blocked workspace_exec (RESTRICTED mode)',
        };
      }
      const cmd = String(args.command ?? '');
      const shellBin = process.platform === 'win32' ? 'cmd.exe' : 'sh';
      const shellArgs = process.platform === 'win32' ? ['/c', cmd] : ['-c', cmd];
      try {
        const execRes = gw.runCommandWithTelemetry(writeGrant, shellBin, shellArgs);
        return {
          ok: true,
          output: JSON.stringify({
            exitCode: 0,
            stdout: execRes.stdout.slice(0, 8000),
            stderr: '',
            backend: execRes.backend,
            networkIsolated: execRes.networkIsolated,
            filesystemIsolated: execRes.filesystemIsolated,
            strippedEnvCount: execRes.strippedEnvCount,
          }),
          summary: `Executed [${execRes.backend}]: ${cmd.slice(0, 45)}`,
        };
      } catch (err) {
        const e = err as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string; message?: string };
        const stdout = typeof e.stdout === 'string' ? e.stdout : e.stdout ? e.stdout.toString('utf8') : '';
        const stderr = typeof e.stderr === 'string' ? e.stderr : e.stderr ? e.stderr.toString('utf8') : '';
        const exitCode = typeof e.status === 'number' ? e.status : 1;
        return {
          ok: false,
          output: JSON.stringify({
            exitCode,
            stdout: stdout.slice(0, 8000),
            stderr: (stderr || e.message || 'Command failed').slice(0, 4000),
          }),
          summary: `Command exited ${exitCode}: ${cmd.slice(0, 40)}`,
        };
      }
    }

    if (call.name === 'builtin.qemu_emulator') {
      if (ctx.effectiveMode !== 'TRUSTED_HOST_EXECUTION') {
        return {
          ok: false,
          output: JSON.stringify({
            error: 'EMULATOR_DENIED_IN_RESTRICTED_MODE',
            message: 'Enable TRUSTED_HOST_EXECUTION in Project Settings to run QEMU/KVM emulation.',
          }),
          summary: 'Blocked qemu_emulator (RESTRICTED mode)',
        };
      }
      const emuRes = runFirmwareInQemuSandbox(
        {
          projectId: ctx.projectId,
          role: ctx.role,
          executionMode: ctx.effectiveMode,
          workspaceRoot: ctx.workspaceRoot,
          writable: ctx.role === 'executor',
          fenceValid: true,
        },
        {
          arch: (args.arch as 'x86_64' | 'aarch64' | 'riscv64' | 'arm') ?? 'x86_64',
          accel: args.accel as 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg' | undefined,
          machine: typeof args.machine === 'string' ? args.machine : undefined,
          memoryMb: typeof args.memoryMb === 'number' ? args.memoryMb : undefined,
          kernelPath: typeof args.kernelPath === 'string' ? args.kernelPath : undefined,
          biosOrFirmwarePath: typeof args.biosOrFirmwarePath === 'string' ? args.biosOrFirmwarePath : undefined,
          initrdPath: typeof args.initrdPath === 'string' ? args.initrdPath : undefined,
          drivePath: typeof args.drivePath === 'string' ? args.drivePath : undefined,
          appendArgs: typeof args.appendArgs === 'string' ? args.appendArgs : undefined,
          timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
        },
      );
      return {
        ok: true,
        output: JSON.stringify(emuRes),
        summary: `QEMU ${emuRes.arch} (accel=${emuRes.accel}, backend=${emuRes.backend})`,
      };
    }

    if (call.name === 'builtin.web_search') {
      if (!ctx.openAiApiKey) {
        return {
          ok: false,
          output: JSON.stringify({ error: 'NO_API_KEY' }),
          summary: 'Web search skipped (no API key)',
        };
      }
      const query = String(args.query ?? '');
      const resp = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.openAiApiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-6-luna',
          store: false,
          tools: [{ type: 'web_search_preview' }],
          input: query,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        return {
          ok: false,
          output: JSON.stringify({ error: `WEB_SEARCH_${resp.status}`, detail: errText.slice(0, 400) }),
          summary: `Web search failed (${resp.status})`,
        };
      }
      const json = (await resp.json()) as { output_text?: string; output?: unknown[] };
      const text =
        json.output_text ??
        extractResponsesOutputText(json.output) ??
        '';
      return {
        ok: true,
        output: JSON.stringify({ query, result: text.slice(0, 8000) }),
        summary: `Web search: ${query.slice(0, 50)}`,
      };
    }

    if (call.name === 'builtin.code_interpreter') {
      if (!ctx.openAiApiKey) {
        return {
          ok: false,
          output: JSON.stringify({ error: 'NO_API_KEY' }),
          summary: 'Code interpreter skipped (no API key)',
        };
      }
      const code = String(args.code ?? '');
      const resp = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.openAiApiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-6.2-sol',
          store: false,
          tools: [{ type: 'code_interpreter', container: { type: 'auto' } }],
          input: `Run this Python code and return the exact output:\n\`\`\`python\n${code}\n\`\`\``,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        return {
          ok: false,
          output: JSON.stringify({ error: `CODE_INTERPRETER_${resp.status}`, detail: errText.slice(0, 400) }),
          summary: `Code interpreter failed (${resp.status})`,
        };
      }
      const json = (await resp.json()) as { output_text?: string; output?: unknown[] };
      const text =
        json.output_text ??
        extractResponsesOutputText(json.output) ??
        '';
      return {
        ok: true,
        output: JSON.stringify({ executed: true, output: text.slice(0, 8000) }),
        summary: 'Executed code in Code Interpreter',
      };
    }

    if (call.name === 'builtin.image_generation') {
      if (!ctx.openAiApiKey) {
        return {
          ok: false,
          output: JSON.stringify({ error: 'NO_API_KEY' }),
          summary: 'Image generation skipped (no API key)',
        };
      }
      const prompt = String(args.prompt ?? '');
      const size = typeof args.size === 'string' && args.size !== 'auto' ? args.size : '1024x1024';
      const resp = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ctx.openAiApiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-image-1',
          prompt,
          size,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        return {
          ok: false,
          output: JSON.stringify({ error: `IMAGE_API_${resp.status}`, detail: errText.slice(0, 400) }),
          summary: `Image generation failed (${resp.status})`,
        };
      }
      const json = (await resp.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
      const item = json.data?.[0];
      const relOut = typeof args.outputPath === 'string' && args.outputPath ? args.outputPath : `assets/gen-${ctx.clock.now()}.png`;
      const absOut = assertPathWithinRoot(ctx.workspaceRoot, relOut);
      mkdirSync(dirname(absOut), { recursive: true });
      if (item?.b64_json) {
        writeFileSync(absOut, Buffer.from(item.b64_json, 'base64'));
      } else if (item?.url) {
        const imgResp = await fetch(item.url);
        const buf = Buffer.from(await imgResp.arrayBuffer());
        writeFileSync(absOut, buf);
      }
      return {
        ok: true,
        output: JSON.stringify({ generated: true, path: relOut, mimeType: 'image/png' }),
        summary: `Generated image ${relOut}`,
      };
    }

    if (call.name === 'builtin.apply_patch') {
      const patchText = String(args.patch ?? '');
      const applied = applyStructuredPatch(gw, writeGrant, readGrant, ctx.workspaceRoot, patchText);
      return {
        ok: true,
        output: JSON.stringify(applied),
        summary: `Applied patch (${applied.touchedFiles.length} updated, ${applied.deletedFiles.length} deleted)`,
      };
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

function extractResponsesOutputText(output: unknown): string {
  if (!Array.isArray(output)) return '';
  const chunks: string[] = [];
  for (const item of output) {
    const rec = item as { type?: string; content?: Array<{ type?: string; text?: string }> };
    if (rec?.type === 'message' && Array.isArray(rec.content)) {
      for (const part of rec.content) {
        if (part?.type === 'output_text' && typeof part.text === 'string') {
          chunks.push(part.text);
        }
      }
    }
  }
  return chunks.join('\n');
}

export interface ApplyPatchResult {
  applied: true;
  touchedFiles: string[];
  deletedFiles: string[];
}

function applyHunksToContent(original: string, hunkLines: string[]): string {
  const srcLines = original.split('\n');
  let out = [...srcLines];
  let idx = 0;

  while (idx < hunkLines.length) {
    const line = hunkLines[idx]!;
    if (!line.startsWith('@@')) {
      idx += 1;
      continue;
    }
    const headerMatch = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    idx += 1;
    const oldChunk: string[] = [];
    const newChunk: string[] = [];
    while (idx < hunkLines.length && !hunkLines[idx]!.startsWith('@@')) {
      const h = hunkLines[idx]!;
      if (h.startsWith('-')) {
        oldChunk.push(h.slice(1));
      } else if (h.startsWith('+')) {
        newChunk.push(h.slice(1));
      } else if (h.startsWith(' ')) {
        oldChunk.push(h.slice(1));
        newChunk.push(h.slice(1));
      }
      idx += 1;
    }

    if (oldChunk.length === 0) {
      const insertAt = headerMatch ? Math.max(0, Math.min(out.length, Number(headerMatch[1]) - 1)) : out.length;
      out.splice(insertAt, 0, ...newChunk);
      continue;
    }

    // Try header line position first, then search entire file
    let foundAt = -1;
    const expectedAt = headerMatch ? Math.max(0, Number(headerMatch[1]) - 1) : 0;
    const matchesAt = (pos: number): boolean => {
      if (pos < 0 || pos + oldChunk.length > out.length) return false;
      for (let k = 0; k < oldChunk.length; k++) {
        if (out[pos + k] !== oldChunk[k]) return false;
      }
      return true;
    };

    if (matchesAt(expectedAt)) {
      foundAt = expectedAt;
    } else {
      for (let pos = 0; pos <= out.length - oldChunk.length; pos++) {
        if (matchesAt(pos)) {
          foundAt = pos;
          break;
        }
      }
    }
    if (foundAt < 0) {
      throw new Error(`PATCH_HUNK_MISMATCH: could not locate expected lines (${oldChunk[0]?.slice(0, 40) ?? ''})`);
    }
    out.splice(foundAt, oldChunk.length, ...newChunk);
  }
  return out.join('\n');
}

export function applyStructuredPatch(
  gw: ToolGateway,
  writeGrant: Parameters<ToolGateway['writeWorkspaceFile']>[0],
  readGrant: Parameters<ToolGateway['readWorkspaceFile']>[0],
  workspaceRoot: string,
  patchText: string,
): ApplyPatchResult {
  if (!writeGrant.fenceValid) {
    throw new Error(`FENCE_DENIED:${writeGrant.fenceReason ?? 'INVALID'}`);
  }
  if (writeGrant.role !== 'executor' || !writeGrant.writable) {
    throw new Error(`WRITE_DENIED_FOR_ROLE:${writeGrant.role}`);
  }

  const lines = patchText.replace(/\r\n/g, '\n').split('\n');
  const touchedFiles: string[] = [];
  const deletedFiles: string[] = [];

  // Format 1: Codex-style structured patch (*** Begin Patch / *** Add|Update|Delete File:)
  if (lines.some((l) => l.startsWith('*** Add File:') || l.startsWith('*** Update File:') || l.startsWith('*** Delete File:'))) {
    let i = 0;
    while (i < lines.length) {
      const line = lines[i]!;
      if (line.startsWith('*** Add File:')) {
        const rel = line.slice('*** Add File:'.length).trim();
        i += 1;
        const body: string[] = [];
        while (i < lines.length && !lines[i]!.startsWith('*** ')) {
          body.push(lines[i]!.startsWith('+') ? lines[i]!.slice(1) : lines[i]!);
          i += 1;
        }
        gw.writeWorkspaceFile(writeGrant, rel, body.join('\n'));
        touchedFiles.push(rel);
      } else if (line.startsWith('*** Delete File:')) {
        const rel = line.slice('*** Delete File:'.length).trim();
        const safePath = assertPathWithinRoot(workspaceRoot, rel);
        if (existsSync(safePath)) unlinkSync(safePath);
        deletedFiles.push(rel);
        i += 1;
      } else if (line.startsWith('*** Update File:')) {
        const rel = line.slice('*** Update File:'.length).trim();
        i += 1;
        const hunkLines: string[] = [];
        while (i < lines.length && !lines[i]!.startsWith('*** ')) {
          hunkLines.push(lines[i]!);
          i += 1;
        }
        const orig = gw.readWorkspaceFile(readGrant, rel);
        const updated = applyHunksToContent(orig, hunkLines);
        gw.writeWorkspaceFile(writeGrant, rel, updated);
        touchedFiles.push(rel);
      } else {
        i += 1;
      }
    }
    return { applied: true, touchedFiles, deletedFiles };
  }

  // Format 2: Standard unified diff (--- a/path / +++ b/path / @@ ... @@)
  if (lines.some((l) => l.startsWith('--- ')) && lines.some((l) => l.startsWith('+++ '))) {
    let i = 0;
    while (i < lines.length) {
      if (lines[i]!.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
        const oldPath = lines[i]!.slice(4).trim().replace(/^a\//, '');
        const newPath = lines[i + 1]!.slice(4).trim().replace(/^b\//, '');
        i += 2;
        const hunkLines: string[] = [];
        while (i < lines.length && !(lines[i]!.startsWith('--- ') && lines[i + 1]?.startsWith('+++ '))) {
          hunkLines.push(lines[i]!);
          i += 1;
        }
        if (newPath === '/dev/null') {
          const safePath = assertPathWithinRoot(workspaceRoot, oldPath);
          if (existsSync(safePath)) unlinkSync(safePath);
          deletedFiles.push(oldPath);
        } else if (oldPath === '/dev/null') {
          const body = hunkLines.filter((l) => l.startsWith('+')).map((l) => l.slice(1)).join('\n');
          gw.writeWorkspaceFile(writeGrant, newPath, body);
          touchedFiles.push(newPath);
        } else {
          const orig = gw.readWorkspaceFile(readGrant, oldPath);
          const updated = applyHunksToContent(orig, hunkLines);
          gw.writeWorkspaceFile(writeGrant, newPath, updated);
          touchedFiles.push(newPath);
        }
      } else {
        i += 1;
      }
    }
    return { applied: true, touchedFiles, deletedFiles };
  }

  throw new Error('PATCH_FORMAT_UNRECOGNIZED: expected Codex structured patch or unified diff');
}
