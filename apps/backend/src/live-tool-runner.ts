import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { ForwardReference } from './assignment-feedback.js';
import { exhaustedTargets } from './live-evidence.js';
import { deskRequestScope, isDeskKind, requestDecision } from './desk-decisions.js';
import { importModel, localGlbMetadata } from './chat-attachments.js';
import { generateXaiMedia, hasXaiToolKey, isXaiMediaTool } from './xai-media.js';
export { hasXaiToolKey, isXaiMediaTool } from './xai-media.js';
import type { CapabilityDescriptor, CapabilityRegistry, MethodologyManager, SkillManager } from '@agent-idea/capabilities';
import { CODEX_BUILTIN_FEATURES } from '@agent-idea/capabilities';
import type { Clock, Role } from '@agent-idea/contracts';
import { getCanonicalToolProfile, type ToolCallItem } from '@agent-idea/model-openai';
import { deskConditions, type ProjectDomainState, type ProjectRuntime } from '@agent-idea/runtime';
import {
  type ExecutionMode,
  type ReferenceGrant,
  type SandboxBackendPreference,
  ToolGateway,
  assertPathWithinRoot,
  redactSecrets,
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
  inspectBinaryFormat,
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
  xaiApiKey?: string;
  signal?: AbortSignal;
  builtinAllowed?: (id: string) => boolean;
  offeredTools?: ReadonlySet<string>;
  referenceGrant?: (alias: string) => ReferenceGrant | undefined;
  intakeSource?: { id: string; text: string };
  deskSnapshot?: ProjectDomainState;
  intakeSuppressed?: boolean;
  planScope?: ReadonlySet<string>;
  forwardReference?: ForwardReference;
  readAssignedModel?: (id: string) => Buffer;
  skillAllowed?: (id: string) => boolean;
  assignmentCurrent?: () => boolean;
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
  sourceChanged?: boolean;
  /** Internal receipt for successful workspace mutations only. Never include bodies or absolute paths. */
  workspaceChange?: { written: string[]; deleted: string[]; omittedPaths: number };
}

/** The chat model never determines which credential an external tool uses. */
export function hasOpenAiToolKey(value?: string | null): value is string {
  const key = value?.trim();
  return !!key && !/\s/.test(key) && !/^(?:sk-ant-|xai-)/i.test(key);
}

function openAiToolHeaders(ctx: LiveToolRunnerContext, input: string) {
  if (!hasOpenAiToolKey(ctx.openAiApiKey)) throw new Error('OPENAI_API_KEY_NOT_CONFIGURED');
  if (redactSecrets(input) !== input) throw new Error('CREDENTIAL_IN_TOOL_INPUT');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.openAiApiKey.trim()}` };
}

function describeLiveCapability(ctx: LiveToolRunnerContext, desc: CapabilityDescriptor) {
  if (desc.kind !== 'builtin' || desc.effects !== 'external') return desc;
  const spec = CODEX_BUILTIN_FEATURES.find(feature => feature.id === desc.id);
  if (!spec) return desc;
  const name = 'builtin.' + spec.featureKey;
  const xai = isXaiMediaTool(name);
  const authenticated = xai ? hasXaiToolKey(ctx.xaiApiKey) : hasOpenAiToolKey(ctx.openAiApiKey);
  const offered = !ctx.offeredTools || ctx.offeredTools.has(name);
  const granted = !!ctx.builtinAllowed?.(spec.id);
  // Registry entries start with the app default. An explicit grant can enable opt-in tools per project.
  const availability = !spec.defaultEnabled && desc.availability === 'disabled' && granted
    ? 'available' : desc.availability;
  const reason = !authenticated ? (xai ? 'XAI_API_KEY_NOT_CONFIGURED' : 'OPENAI_API_KEY_NOT_CONFIGURED') :
    availability !== 'available' ? 'CAPABILITY_UNAVAILABLE' :
    !offered ? 'TOOL_NOT_OFFERED' :
    !spec.recommendedRoles.includes(ctx.role) || !granted ? 'BUILTIN_DENIED' : undefined;
  return {
    ...desc, provider: xai ? 'xai' : 'openai', callable: !reason, reason,
    availability: !authenticated && availability === 'available' ? 'needs-auth' : availability,
  };
}

function workspaceOutcome(root: string, written: string[], deleted: string[] = []) {
  const change: NonNullable<LiveToolCallResult['workspaceChange']> = { written: [], deleted: [], omittedPaths: 0 };
  const base = realpathSync(root);
  for (const [files, target] of [[written, change.written], [deleted, change.deleted]] as const) {
    for (const path of files) {
      const rel = relative(base, assertPathWithinRoot(base, path)).replace(/\\/g, '/');
      if (/(^|\/)(?:\.git|\.agent-idea)(?:\/|$)/i.test(rel)) continue;
      if (change.written.length + change.deleted.length >= 8 || rel.length > 192 ||
          /[\p{Cc}\p{Cf}]|^(?:\/|[a-z]:)|(?:^|\/)\.\.(?:\/|$)/iu.test(rel) || redactSecrets(rel) !== rel) {
        change.omittedPaths++;
      } else {
        target.push(rel);
      }
    }
  }
  return change.written.length || change.deleted.length || change.omittedPaths
    ? { sourceChanged: true, workspaceChange: change } : { sourceChanged: false };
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
 * Executes a single model tool call inside the project's ToolGateway and capability boundaries.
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
  const readForModel = (path: string, summary: string): LiveToolCallResult => {
    const file = realpathSync(assertPathWithinRoot(ctx.workspaceRoot, path));
    if (/\.glb$/i.test(file) && call.name === 'workspace.read' && (ctx.role === 'executor' || ctx.role === 'reviewer')) {
      const { stoppedScopes } = ctx.runtime.getState();
      if (ctx.signal?.aborted || stoppedScopes.includes('*') || stoppedScopes.includes(ctx.sessionId)) {
        throw new Error('LOCAL_MODEL_ASSET');
      }
      const metadata = localGlbMetadata(gw, readGrant, path);
      return {
        ok: false,
        output: JSON.stringify({
          error: 'LOCAL_MODEL_ASSET', metadata,
          guidance: 'Keep bytes local. Compare metadata.sha256 for this entire file with the expected SHA-256 of the ' +
            'corresponding attachment in the current assignment. Name and size alone cannot establish identity. ' +
            'A mismatch fails identity. A missing digest leaves identity unverified. ' +
            'Check the requested path via deliverable.verify artifactChecks with expectFormat="glb". ' +
            'Use a compatible local decoder or offline build conversion. If the matching loader and sidecar exist, ' +
            'assets/agent-glb.js then <path>.js expose await AgentGLB.load(path) with Meshopt. ' +
            'Verify decoding and rendering separately. Missing extension metadata means unknown.',
        }),
        summary: 'GLB text read denied. Local asset metadata only.',
      };
    }
    if (/\.glb(?:\.js)?$|[\\/]agent-glb\.js$/i.test(file)) throw new Error('LOCAL_MODEL_ASSET');
    const binary = /\.(jpe?g|png|gif|webp|mp3|mp4|wav|webm|pdf|zip|wasm)$/i.exec(file);
    if (binary) {
      // Check the same grant and regular-file boundary without interpreting payload or embedded metadata as text.
      gw.readWorkspaceBytes(readGrant, path, 0);
      return {
        ok: false,
        output: JSON.stringify({
          error: 'LOCAL_BINARY_ASSET',
          metadata: { extension: binary[1]!.toLowerCase(), byteLength: statSync(file).size },
          guidance: 'Use the local asset path directly. Verify the artifact or exercise it in a preview.',
        }),
        summary: 'Binary text read denied. Local file metadata only.',
      };
    }
    return { ok: true, output: gw.readWorkspaceFile(readGrant, path), summary };
  };

  try {
    if (ctx.assignmentCurrent?.() === false) throw new Error('STALE_ASSIGNMENT');
    if (ctx.offeredTools && !ctx.offeredTools.has(call.name)) throw new Error('TOOL_NOT_OFFERED');
    if (call.name === 'reference.read') {
      try {
        const { alias, path = '.', offset = 0 } = args;
        const state = ctx.runtime.getState();
        if (typeof alias !== 'string' || typeof path !== 'string' || typeof offset !== 'number' ||
            Object.keys(args).some(key => !['alias', 'path', 'offset'].includes(key)) ||
            ctx.signal?.aborted || state.stoppedScopes.includes('*') || state.stoppedScopes.includes(ctx.sessionId)) {
          throw new Error('REFERENCE_ACCESS_DENIED');
        }
        const grant = ctx.referenceGrant?.(alias);
        if (!grant || grant.alias !== alias) throw new Error('REFERENCE_ACCESS_DENIED');
        const page = gw.readReference(readGrant, grant, path, offset);
        return { ok: true, output: JSON.stringify(page), summary: 'Read untrusted reference ' + alias };
      } catch {
        return { ok: false, output: '{"error":"REFERENCE_ACCESS_DENIED"}', summary: 'Reference access denied' };
      }
    }
    if (call.name.startsWith('builtin.')) {
      const spec = CODEX_BUILTIN_FEATURES.find(f => call.name === 'builtin.' + f.featureKey);
      if (!spec || !spec.recommendedRoles.includes(ctx.role) ||
          !(ctx.builtinAllowed?.(spec.id) ?? (spec.effects !== 'external' && spec.defaultEnabled))) {
        throw new Error('BUILTIN_DENIED');
      }
      const state = ctx.runtime.getState();
      if (state.stoppedScopes.includes('*') || state.stoppedScopes.includes(ctx.sessionId)) {
        throw new Error('BUILTIN_STOPPED');
      }
    }
    if (['capabilities.list', 'capabilities.search', 'capabilities.describe'].includes(call.name)) {
      const importTool = getCanonicalToolProfile('executor').tools.find(t => t.name === 'attachments.import_model')!;
      const importer = {
        id: importTool.name, name: importTool.name, kind: 'tool', description: importTool.description,
        role: 'executor', requires: 'A current assignment linked to a user-selected GLB',
        callable: ctx.role === 'executor' && !!ctx.readAssignedModel &&
          (!ctx.offeredTools || ctx.offeredTools.has(importTool.name)),
      };
      if (call.name !== 'capabilities.describe') {
        const listing = call.name === 'capabilities.list';
        const query = String((listing ? args.filter : args.query) ?? '').trim().toLowerCase();
        const all = [...ctx.registry.list(ctx.projectId).map(d => describeLiveCapability(ctx, d)), importer];
        const tokens = query.split(/[\s,;|/]+/).map(t => t.replace(/[^a-z0-9_.:-]/g, '')).filter(t => t.length >= 2);
        const matches = !tokens.length ? all : all.filter(c => {
          const hay = [c.id, c.name, c.description, c.kind].join(' ').toLowerCase();
          return tokens.some(tok => hay.includes(tok));
        });
        return {
          ok: true,
          output: JSON.stringify(matches.length || !tokens.length ? matches :
            { matches: [], [listing ? 'filter' : 'query']: query, availableIds: all.map(c => c.id) }),
          summary: (listing ? 'Listed ' : 'Found ') + matches.length + ' capabilities',
        };
      }
      const id = String(args.id ?? '').trim();
      if (id.replace(':', '.') === importer.id) {
        return { ok: true, output: JSON.stringify({ ...importer, inputSchema: importTool.parameters }),
          summary: 'Described assigned Executor GLB import' };
      }
      const canonical = id.replace(':', '.');
      const desc = ctx.registry.describe(id.replace(/^builtin\./, 'builtin:'), ctx.projectId);
      const tool = getCanonicalToolProfile(ctx.role).tools.find(t => t.name === canonical);
      if (!desc && tool && (!ctx.offeredTools || ctx.offeredTools.has(tool.name))) {
        return {
          ok: true,
          output: JSON.stringify({ id: tool.name, name: tool.name, description: tool.description, inputSchema: tool.parameters }),
          summary: `Described role tool ${tool.name}`,
        };
      }
      return {
        ok: Boolean(desc),
        output: JSON.stringify(desc ? describeLiveCapability(ctx, desc) : { error: 'NOT_FOUND' }),
        summary: desc ? `Described capability ${id}` : `Capability not found: ${id}`,
      };
    }

    if (call.name === 'skills.read') {
      const skillId = String(args.skillId ?? '');
      const relPath = typeof args.relPath === 'string' && args.relPath.trim() ? args.relPath.trim() : 'SKILL.md';
      const pkg = ctx.skillManager.listSkills(ctx.projectId).find((s) => s.id === skillId);
      if (!pkg || ctx.skillAllowed?.(skillId) === false) throw new Error('SKILL_DISABLED_OR_NOT_FOUND');
      const content = gw.readSkillFile(readGrant, pkg.rootDir, relPath);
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

    if (call.name === 'feedback.forward') {
      if (ctx.role !== 'conversation' || ctx.sessionId !== 'conv-' + ctx.projectId ||
          ctx.projectId !== ctx.runtime.projectId || !ctx.intakeSource || !ctx.forwardReference) {
        throw new Error('FEEDBACK_REQUIRES_LIVE_CONVERSATION');
      }
      const receipt = await ctx.forwardReference(args);
      return {
        ok: true,
        output: JSON.stringify({ ...receipt, acknowledged: false }),
        summary: `Reference ${receipt.status} for ${receipt.milestoneId}`,
      };
    }

    if (call.name === 'intake.propose') {
      if (ctx.role !== 'conversation') throw new Error('INTAKE_REQUIRES_CONVERSATION');
      if (ctx.intakeSuppressed) throw new Error('DESK_DECISION_REQUIRED');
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
        activity?: unknown,
      ) => {
        const existing = existingId ? ctx.runtime.getState().checklists[existingId] : undefined;
        const normalizedAction = (action ?? '').toUpperCase();
        const source = ctx.intakeSource;
        if (!subj && !existing) throw new Error('INTAKE_SUBJECT_REQUIRED');
        const requiresSourceChange = activity === 'IMPLEMENT' || existing?.requiresSourceChange === true ||
          (activity == null && !!source && typeof proposal.originalMessage === 'string' && !rawClauses);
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
          if (source || (subj && subj !== existing.subject) || requiresSourceChange !== existing.requiresSourceChange) {
            await ctx.runtime.commitDurableMutation(
              `subj-${existing.id}-g${nextGen}-${ctx.clock.now()}`,
              existing.id,
              'CHECKLIST_COMMITTED',
              'conversation',
              {
                checklist: {
                  ...existing,
                  subject: subj || existing.subject,
                  reasonId: source?.id ?? existing.reasonId,
                  requiresSourceChange,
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
            reasonId: source?.id ?? `prompt-${ctx.clock.now()}`,
            requiresSourceChange,
            generation: 1,
            state: 'NEW',
            activeDocumentRef: docRef,
          },
        });
        try {
          gw.writeRuntimeDocument(
            writeGrant,
            docRef,
            `# Checklist ${chkId}\n\n- **Subject:** ${subj}\n- **State:** NEW\n- **Generation:** 1\n\n## Intake Notes\n${source?.text ?? subj}\n`,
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
        return isRevision ? '' : (ctx.intakeSource?.text ?? '').trim().split('\n')[0]!.slice(0, 120);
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
          await upsertOrReviseChecklist(subj, i + 1, targetId, action, item.activity ?? proposal.activity);
        }
      } else {
        const targetId = typeof proposal.checklistId === 'string' ? proposal.checklistId : undefined;
        const action = typeof proposal.action === 'string' ? proposal.action.toUpperCase() : undefined;
        const subj = extractClauseSubject(proposal, Boolean(targetId && action === 'REVISE'));
        await upsertOrReviseChecklist(subj, 1, targetId, action, proposal.activity);
      }

      ctx.onStateChanged?.('CHECKLIST_UPDATED');
      return {
        ok: true,
        output: JSON.stringify({ admitted: true, checklistIds: committedIds, revisedChecklistIds: revisedIds }),
        summary: `Committed ${committedIds.length}, revised ${revisedIds.length} checklist item(s)`,
      };
    }

    if (call.name === 'documents.write') {
      if (ctx.role !== 'coordinator' && Object.hasOwn(args, 'checklistId')) {
        throw new Error('CHECKLIST_DOCUMENT_COORDINATOR_ONLY');
      }
      const relPath = normalizeDocRelPath(String(args.docRef ?? `doc-${ctx.clock.now()}.md`));
      const holds = deskConditions(ctx.runtime.getState());
      if (ctx.role === 'coordinator' && [...holds.protectedPlans].some(id =>
          id === args.checklistId || relPath === ctx.runtime.getState().checklists[id]?.activeDocumentRef ||
          relPath === `.agent-idea/docs/checklists/${id}.md`)) throw new Error('DESK_DECISION_REQUIRED');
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
      return readForModel(hit, `Read document ${hit}`);
    }

    if (call.name === 'plan.propose') {
      if (ctx.role !== 'coordinator') throw new Error('COORDINATOR_REQUIRED');
      const proposal = (args.proposal ?? {}) as Record<string, unknown>;
      const rawMilestones = Array.isArray(proposal.milestones)
        ? proposal.milestones
        : Array.isArray(proposal.items)
          ? proposal.items
          : [proposal];
      const planned: Array<{ id: string; title: string; description: string; checklistIds: string[] }> = [];
      const proposedIds = new Set<string>();
      const touchedChecklistIds = new Set<string>();
      // Do not let a new plan rename exhausted work or implicitly add it to a sibling request.
      const state = ctx.runtime.getState();
      const exhausted = exhaustedTargets(state.milestones);
      const held = deskConditions(state);
      const outsidePlan = (id:string) => held.protectedPlans.has(id) || (ctx.planScope && !ctx.planScope.has(id));
      const unavailable = (id: string) => exhausted.has(id) && exhausted.get(id) === state.checklists[id]?.generation;
      const defaultTargets = Object.keys(state.checklists).filter(id => !unavailable(id) && !outsidePlan(id));
      for (const item of rawMilestones) {
        const m = (item ?? {}) as Record<string, unknown>;
        const targets = Array.isArray(m.checklistIds) ? m.checklistIds.map(String) : defaultTargets;
        if (ctx.runtime.isScopeFenced(deskRequestScope) || held.milestones.has(String(m.id)) ||
            targets.some(outsidePlan) || (!targets.length && (held.protectedPlans.size || ctx.planScope))) {
          throw new Error('DESK_DECISION_REQUIRED');
        }
        if (targets.some(unavailable) || (!targets.length && exhausted.size)) {
          throw new Error('LIVE_ATTEMPT_LIMIT_REACHED');
        }
      }
      for (let i = 0; i < rawMilestones.length; i++) {
        const m = (rawMilestones[i] ?? {}) as Record<string, unknown>;
        const msId = String(m.id ?? `ms-${ctx.clock.now()}-${i + 1}`);
        const currentHolds = deskConditions(ctx.runtime.getState());
        if (ctx.runtime.isScopeFenced(deskRequestScope) || currentHolds.milestones.has(msId)) {
          throw new Error('DESK_DECISION_REQUIRED');
        }
        proposedIds.add(msId);
        const title = String(m.title ?? m.name ?? m.goal ?? `Milestone ${i + 1}`).slice(0, 100);
        const description = String(m.description ?? m.scope ?? m.summary ?? title);
        const checklistIds = Array.isArray(m.checklistIds)
          ? m.checklistIds.map(String)
          : defaultTargets;
        const targetChecklistGenerations: Record<string, number> = {};
        for (const cid of checklistIds) {
          if (currentHolds.protectedPlans.has(cid)) throw new Error('DESK_DECISION_REQUIRED');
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
        if (ctx.runtime.isScopeFenced(deskRequestScope) || deskConditions(ctx.runtime.getState()).milestones.has(existingMs.id)) continue;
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

    if (call.name === 'attachments.import_model') {
      const { stoppedScopes } = ctx.runtime.getState();
      if (ctx.role !== 'executor' || !ctx.readAssignedModel || stoppedScopes.includes('*') ||
          stoppedScopes.includes(ctx.sessionId)) throw new Error('MODEL_IMPORT_DENIED');
      const data = importModel(gw, writeGrant, ctx.readAssignedModel(String(args.id)), String(args.path), args.offline === true);
      return { ok: true, output: JSON.stringify(data), sourceChanged: data.changed,
        summary: `Verified ${args.path} (${data.sizeBytes} bytes, SHA-256 ${data.sha256})` };
    }

    if (call.name === 'workspace.read') {
      const path = String(args.path ?? '');
      return readForModel(path, `Read ${path}`);
    }

    if (call.name === 'workspace.write') {
      const path = String(args.path ?? '');
      const changed = gw.writeChangedText(writeGrant, path, String(args.content ?? ''));
      const written = assertPathWithinRoot(ctx.workspaceRoot, path);
      return { ok: true, output: JSON.stringify({ written, changed }), ...workspaceOutcome(ctx.workspaceRoot, changed ? [path] : []),
        summary: `${changed ? 'Wrote' : 'Unchanged'} ${path}` };
    }

    if (call.name === 'ui.render_widget') {
      const rawWidget = (args.widget && typeof args.widget === 'object'
        ? (args.widget as Record<string, unknown>)
        : args) as Record<string, unknown>;
      if (isDeskKind(rawWidget.kind)) {
        if (ctx.role !== 'conversation' || !ctx.intakeSource || !ctx.deskSnapshot ||
            ctx.projectId !== ctx.runtime.projectId || !ctx.onUiWidget) throw new Error('DESK_REQUEST_DENIED');
        const card = await requestDecision(ctx.runtime, ctx.deskSnapshot, ctx.intakeSource.id, rawWidget, ctx.clock.now());
        ctx.onUiWidget(card);
        return { ok:true, output:JSON.stringify({ widgetId:card.id, status:'WAITING_FOR_USER' }),
          summary:`Awaiting user response to ${card.kind}` };
      }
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
      if (ctx.role !== 'coordinator' && ctx.role !== 'executor') throw new Error('SESSION_SEND_DENIED');
      const to = String(args.to ?? '');
      const kind = String(args.kind ?? 'MESSAGE');
      if (!ctx.onSessionMessage || !ctx.listSessions?.().some(s => s.sessionId === to && !s.archived))
        throw new Error('SESSION_UNAVAILABLE');
      if (kind === 'USER_FEEDBACK') throw new Error('USE_FEEDBACK_FORWARD');
      ctx.onSessionMessage(ctx.sessionId, to, kind, args.payload ?? {});
      return { ok: true, output: JSON.stringify({ recorded: true, delivered: false, to, kind }), summary: `Recorded ${kind} for ${to}` };
    }

    if (call.name === 'review.submit_verdict') {
      if (ctx.role !== 'reviewer') throw new Error('REVIEWER_REQUIRED');
      const v = (args.verdict && typeof args.verdict === 'object' ? args.verdict : args) as Record<string, unknown>;
      const verdictStr = String(v.verdict ?? v.status ?? '').toUpperCase();
      if (!['PASS', 'PARTIAL', 'FAIL', 'STALE', 'BLOCKED'].includes(verdictStr)) throw new Error('INVALID_REVIEW_VERDICT');
      const summary = String(v.summary ?? v.reason ?? 'Review completed');
      const findings = Array.isArray(v.findings) ? v.findings : [];
      if (verdictStr === 'PASS' && findings.some(f => f?.blocking === true)) throw new Error('BLOCKING_REVIEW_FINDING');
      ctx.onReviewVerdict?.({ verdict: verdictStr, summary, findings });
      return {
        ok: true,
        output: JSON.stringify({ recorded: true, verdict: verdictStr, summary }),
        summary: `Submitted verdict ${verdictStr}`,
      };
    }

    if (call.name === 'report.submit') {
      if (ctx.role !== 'reporter') throw new Error('REPORTER_REQUIRED');
      const r = (args.report ?? args) as Record<string, unknown>;
      const kind = String(r.kind ?? 'INTERMEDIATE').toUpperCase();
      const summary = String(r.summary ?? r.text ?? r.message ?? 'Report submitted');
      const checklistIds = Array.isArray(r.checklistIds)
        ? r.checklistIds.map(String)
        : Object.keys(ctx.runtime.getState().checklists);
      const verdict = typeof r.verdict === 'string' ? r.verdict.toUpperCase() : 'PARTIAL';
      // Only the controller may transition a checklist or milestone to success.
      if (kind === 'FINAL' && (verdict !== 'PASS' || !checklistIds.length ||
          checklistIds.some(id => ctx.runtime.getState().checklists[id]?.state !== 'DONE'))) {
        throw new Error('REPORT_TARGET_INCOMPLETE');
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
          ...readGrant,
          writable: ctx.role === 'executor',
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

    if (call.name === 'builtin.web_search' || call.name === 'builtin.code_interpreter') {
      const search = call.name === 'builtin.web_search';
      const value = search ? args.query : args.code;
      if (typeof value !== 'string' || !value.trim()) throw new Error('MISSING_TOOL_INPUT');
      const tool = search ? { type: 'web_search' } : { type: 'code_interpreter', container: { type: 'auto' } };
      const resp = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        redirect: 'error',
        headers: openAiToolHeaders(ctx, value),
        body: JSON.stringify({
          model: search ? 'gpt-6-luna' : 'gpt-6.2-sol',
          store: false,
          tools: [tool],
          tool_choice: 'required',
          include: search ? ['web_search_call.action.sources'] : ['code_interpreter_call.outputs'],
          input: search ? value : `Execute this Python code verbatim. Return the exact output:\n${value}`,
        }),
      });
      if (!resp.ok) throw new Error(`${tool.type.toUpperCase()}_${resp.status}`);
      const json = await resp.json() as {
        output_text?: string;
        output?: Array<{ type?: string; status?: string; action?: { sources?: Array<{ url?: string }> };
          outputs?: Array<{ type?: string; logs?: string }> }>;
      };
      const calls = (json.output ?? []).filter(o => o.type === tool.type + '_call' && o.status === 'completed');
      if (!calls.length) throw new Error('PROVIDER_TOOL_CALL_MISSING');
      const answer = redactSecrets(json.output_text || extractResponsesOutputText(json.output)).trim().slice(0, 8000);
      if (search) {
        const sources = [...new Set(calls.flatMap(c => c.action?.sources ?? []).map(s => s.url)
          .filter(url => typeof url === 'string' && /^https?:\/\//i.test(url) && redactSecrets(url) === url))].slice(0, 12);
        if (!answer && !sources.length) throw new Error('SEARCH_OUTPUT_MISSING');
        return {
          ok: true, output: JSON.stringify({ query: value, result: answer, sources }),
          summary: `Web search completed (${sources.length} sources)`,
        };
      }
      const logs = calls.flatMap(c => c.outputs ?? []).filter(o => o.type === 'logs')
        .map(o => o.logs ?? '').join('\n');
      if (!logs && !answer) throw new Error('INTERPRETER_OUTPUT_MISSING');
      if (/Traceback \(most recent call last\)/.test(logs)) throw new Error('INTERPRETER_TRACEBACK');
      return {
        ok: true,
        output: JSON.stringify({ executed: true, output: redactSecrets(logs).slice(0, 8000) || answer, evidence: logs ? 'logs' : 'response' }),
        summary: `Code Interpreter completed (${logs ? 'logs' : 'response'})`,
      };
    }

    if (isXaiMediaTool(call.name)) {
      return await generateXaiMedia(ctx, call.name, args, (path, bytes) => gw.createWorkspaceAsset(writeGrant, path, bytes));
    }

    if (call.name === 'builtin.image_generation') {
      const epoch = ctx.runtime.getState().safetyEpoch;
      const checkGrant = () => {
        if (ctx.assignmentCurrent?.() === false) throw new Error('STALE_ASSIGNMENT');
        const state = ctx.runtime.getState();
        if (ctx.role !== 'executor' || !ctx.builtinAllowed?.('builtin:image_generation')) throw new Error('IMAGE_GENERATION_DENIED');
        if (state.safetyEpoch !== epoch || state.stoppedScopes.includes('*') || state.stoppedScopes.includes(ctx.sessionId)) {
          throw new Error('IMAGE_GENERATION_REVOKED');
        }
      };
      checkGrant();
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      const size = args.size ?? '1024x1024';
      const background = args.background ?? 'auto';
      if (!prompt || !['1024x1024', '1024x1536', '1536x1024', 'auto'].includes(String(size)) ||
          !['auto', 'opaque', 'transparent'].includes(String(background))) throw new Error('INVALID_IMAGE_REQUEST');
      const path = String(args.outputPath ?? `assets/gen-${ctx.clock.now()}.png`);
      if (!/^(?:assets|public\/images)\/(?:[\w-]+\/)*[\w.-]+\.png$/i.test(path)) throw new Error('INVALID_IMAGE_PATH');
      if (existsSync(assertPathWithinRoot(ctx.workspaceRoot, path))) throw new Error('IMAGE_TARGET_EXISTS');
      const model = 'gpt-image-2.5-sunburst';
      const resp = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        redirect: 'error',
        headers: openAiToolHeaders(ctx, prompt),
        body: JSON.stringify({ model, prompt, size, background, output_format: 'png', n: 1 }),
      });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({})) as { error?: { code?: string } };
        const code = String(body.error?.code ?? 'request_failed').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60);
        throw new Error(`IMAGE_API_${resp.status}:${code}`);
      }
      const json = await resp.json() as { data?: Array<{ b64_json?: string }> };
      const encoded = json.data?.[0]?.b64_json;
      if (typeof encoded !== 'string' || !encoded) throw new Error('IMAGE_DATA_MISSING');
      const bytes = Buffer.from(encoded, 'base64');
      const png = inspectBinaryFormat(bytes);
      if (png.format !== 'png' || !png.dimensions?.width || !png.dimensions.height ||
          bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.toString('ascii', -8 + bytes.length, bytes.length - 4) !== 'IEND') {
        throw new Error('IMAGE_INVALID_PNG');
      }
      checkGrant();
      gw.createWorkspaceAsset(writeGrant, path, bytes);
      return {
        ok: true,
        output: JSON.stringify({ generated: true, model, path, mimeType: 'image/png', ...png.dimensions, byteLength: bytes.length }),
        summary: `Generated ${png.detail} at ${path}`,
      };
    }

    if (call.name === 'builtin.apply_patch') {
      const patchText = String(args.patch ?? '');
      const applied = applyStructuredPatch(gw, writeGrant, readGrant, ctx.workspaceRoot, patchText);
      return {
        ok: true,
        output: JSON.stringify(applied),
        ...workspaceOutcome(ctx.workspaceRoot, applied.touchedFiles, applied.deletedFiles),
        summary: `Applied patch (${applied.touchedFiles.length} updated, ${applied.deletedFiles.length} deleted)`,
      };
    }

    return {
      ok: false,
      output: JSON.stringify({ error: `UNHANDLED_TOOL:${call.name}` }),
      summary: `Unhandled tool ${call.name}`,
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : 'TOOL_EXEC_ERROR');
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
        if (gw.writeChangedText(writeGrant, rel, body.join('\n'))) touchedFiles.push(rel);
      } else if (line.startsWith('*** Delete File:')) {
        const rel = line.slice('*** Delete File:'.length).trim();
        if (gw.deleteWorkspaceFile(writeGrant, rel)) deletedFiles.push(rel);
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
        if (gw.writeChangedText(writeGrant, rel, updated)) touchedFiles.push(rel);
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
          if (gw.deleteWorkspaceFile(writeGrant, oldPath)) deletedFiles.push(oldPath);
        } else if (oldPath === '/dev/null') {
          const body = hunkLines.filter((l) => l.startsWith('+')).map((l) => l.slice(1)).join('\n');
          if (gw.writeChangedText(writeGrant, newPath, body)) touchedFiles.push(newPath);
        } else {
          const orig = gw.readWorkspaceFile(readGrant, oldPath);
          const updated = applyHunksToContent(orig, hunkLines);
          if (gw.writeChangedText(writeGrant, newPath, updated)) touchedFiles.push(newPath);
        }
      } else {
        i += 1;
      }
    }
    return { applied: true, touchedFiles, deletedFiles };
  }

  throw new Error('PATCH_FORMAT_UNRECOGNIZED: expected Codex structured patch or unified diff');
}
