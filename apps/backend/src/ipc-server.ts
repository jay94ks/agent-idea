import { z } from 'zod';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CapabilityRegistry,
  SkillManager,
  registerCodexBuiltinFeatures,
  resolveEffectiveBuiltinFeatures,
} from '@agent-idea/capabilities';
import { RealClock, RiskTierSchema, RoleSchema } from '@agent-idea/contracts';
import {
  type CatalogModelEntry,
  type ModelTurnRequest,
  OpenAIResponsesProvider,
  type ToolCallItem,
  composeRolePrompt,
  fetchOpenAIModelCatalog,
  selectModelFromCatalog,
} from '@agent-idea/model-openai';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, ProjectRuntime, RecoveryManager } from '@agent-idea/runtime';
import {
  detectEmulatorCapabilities,
  detectSystemSandbox,
  runFirmwareInQemuSandbox,
} from '@agent-idea/workspace';
import { executeLiveToolCall } from './live-tool-runner.js';
import { OnboardingManager } from './onboarding.js';

const SandboxConfigPatchSchema = z.object({
  backend: z.string().optional(),
  allowNetwork: z.boolean().optional(),
  networkMode: z.enum(['none', 'bridge', 'host', 'allowlist']).optional(),
  allowedHosts: z.string().optional(),
  dnsServers: z.string().optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).optional(),
  memoryLimitMb: z.number().int().min(128).max(16384).optional(),
  cpuLimit: z.number().int().min(1).max(32).optional(),
  dockerImage: z.string().min(1).optional(),
  readOnlySkillsMount: z.boolean().optional(),
  wslDistro: z.string().optional(),
  chrootRootfs: z.string().optional(),
  sandboxieBoxPrefix: z.string().optional(),
  vGpu: z.boolean().optional(),
  qemuArch: z.enum(['x86_64', 'aarch64', 'riscv64', 'arm']).optional(),
  qemuAccel: z.enum(['auto', 'kvm', 'hvf', 'whpx', 'tcg']).optional(),
});

const ProjectSandboxConfigPatchSchema = z.object({
  backend: z.string().nullable().optional(),
  allowNetwork: z.boolean().nullable().optional(),
  networkMode: z.enum(['none', 'bridge', 'host', 'allowlist']).nullable().optional(),
  allowedHosts: z.string().nullable().optional(),
  dnsServers: z.string().nullable().optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).nullable().optional(),
  memoryLimitMb: z.number().int().min(128).max(16384).nullable().optional(),
  cpuLimit: z.number().int().min(1).max(32).nullable().optional(),
  dockerImage: z.string().min(1).nullable().optional(),
  readOnlySkillsMount: z.boolean().nullable().optional(),
  wslDistro: z.string().nullable().optional(),
  chrootRootfs: z.string().nullable().optional(),
  sandboxieBoxPrefix: z.string().nullable().optional(),
  vGpu: z.boolean().nullable().optional(),
  qemuArch: z.enum(['x86_64', 'aarch64', 'riscv64', 'arm']).nullable().optional(),
  qemuAccel: z.enum(['auto', 'kvm', 'hvf', 'whpx', 'tcg']).nullable().optional(),
});

const EmulatorProfilePatchSchema = z.object({
  defaultMachine: z.string().optional(),
  defaultAccel: z.enum(['auto', 'kvm', 'hvf', 'whpx', 'tcg']).optional(),
  defaultMemoryMb: z.number().int().min(32).max(4096).optional(),
  defaultImageId: z.string().nullable().optional(),
});

export const IpcRequestSchema = z.discriminatedUnion('type', [
  z.object({ id: z.string(), type: z.literal('PROJECT_LIST') }),
  z.object({
    id: z.string(),
    type: z.literal('PROJECT_NEW'),
    projectId: z.string(),
    name: z.string().optional(),
    targetDir: z.string().min(1),
  }),
  z.object({ id: z.string(), type: z.literal('PROJECT_IMPORT_FOLDER'), projectId: z.string(), name: z.string(), path: z.string() }),
  z.object({ id: z.string(), type: z.literal('PROJECT_IMPORT_GIT'), projectId: z.string(), name: z.string(), path: z.string() }),
  z.object({
    id: z.string(),
    type: z.literal('PROJECT_OPEN_FOLDER'),
    projectId: z.string(),
    name: z.string(),
    targetDir: z.string().min(1),
  }),
  z.object({ id: z.string(), type: z.literal('PROJECT_REOPEN'), projectId: z.string() }),
  z.object({ id: z.string(), type: z.literal('STATUS_SNAPSHOT'), projectId: z.string() }),
  z.object({
    id: z.string(),
    type: z.literal('SET_EXECUTION_MODE'),
    projectId: z.string(),
    executionMode: z.enum(['RESTRICTED', 'TRUSTED_HOST_EXECUTION']),
  }),
  z.object({ id: z.string(), type: z.literal('CONTROL_STOP'), projectId: z.string(), scopeId: z.string().optional() }),
  z.object({ id: z.string(), type: z.literal('CONTROL_RESUME'), projectId: z.string(), scopeId: z.string().optional() }),
  z.object({
    id: z.string(),
    type: z.literal('CHAT_SEND'),
    projectId: z.string(),
    text: z.string(),
    replyToReportId: z.string().optional(),
    attachments: z
      .array(
        z.object({
          name: z.string(),
          mimeType: z.string(),
          dataUrl: z.string().optional(),
        }),
      )
      .optional(),
  }),
  z.object({ id: z.string(), type: z.literal('GET_CAPABILITIES'), projectId: z.string().optional() }),
  z.object({ id: z.string(), type: z.literal('GET_BUILTIN_FEATURES'), projectId: z.string().optional() }),
  z.object({ id: z.string(), type: z.literal('EMULATOR_DETECT') }),
  z.object({
    id: z.string(),
    type: z.literal('EMULATOR_RUN'),
    projectId: z.string(),
    arch: z.enum(['x86_64', 'aarch64', 'riscv64', 'arm']),
    accel: z.enum(['auto', 'kvm', 'hvf', 'whpx', 'tcg']).optional(),
    machine: z.string().optional(),
    memoryMb: z.number().optional(),
    kernelPath: z.string().optional(),
    biosOrFirmwarePath: z.string().optional(),
    initrdPath: z.string().optional(),
    drivePath: z.string().optional(),
    appendArgs: z.string().optional(),
    timeoutMs: z.number().optional(),
  }),
  z.object({ id: z.string(), type: z.literal('SKILL_LIST'), projectId: z.string().optional() }),
  z.object({
    id: z.string(),
    type: z.literal('SKILL_UPSERT'),
    scope: z.enum(['app', 'project']),
    projectId: z.string().optional(),
    name: z.string().min(1),
    description: z.string().min(1),
    instructionsBody: z.string(),
  }),
  z.object({
    id: z.string(),
    type: z.literal('SKILL_INSTALL'),
    scope: z.enum(['app', 'project']),
    projectId: z.string().optional(),
    sourcePath: z.string().min(1),
  }),
  z.object({
    id: z.string(),
    type: z.literal('SKILL_REMOVE'),
    skillId: z.string().min(1),
    projectId: z.string().optional(),
  }),
  z.object({
    id: z.string(),
    type: z.literal('SET_OPENAI_API_KEY'),
    apiKey: z.string().min(1),
    model: z.string().optional(),
  }),
  z.object({ id: z.string(), type: z.literal('CLEAR_OPENAI_API_KEY') }),
  z.object({ id: z.string(), type: z.literal('GET_PROVIDER_STATUS') }),
  z.object({ id: z.string(), type: z.literal('TEST_OPENAI_CONNECTION'), model: z.string().optional() }),
  z.object({ id: z.string(), type: z.literal('GET_MODEL_CATALOG'), refresh: z.boolean().optional() }),
  z.object({ id: z.string(), type: z.literal('SET_ROLE_MODEL'), role: RoleSchema, modelId: z.string() }),
  z.object({ id: z.string(), type: z.literal('SET_SESSION_MODEL'), projectId: z.string(), sessionId: z.string(), modelId: z.string().min(1) }),
  z.object({
    id: z.string(),
    type: z.literal('OPEN_SESSION_WITH_AUTO_MODEL'),
    projectId: z.string(),
    sessionId: z.string(),
    role: RoleSchema,
    riskTier: RiskTierSchema.optional(),
    specialization: z.string().optional(),
    requiresMultimodal: z.boolean().optional(),
  }),
  z.object({ id: z.string(), type: z.literal('GET_APP_SETTINGS') }),
  z.object({
    id: z.string(),
    type: z.literal('EMULATOR_IMAGE_ADD'),
    scope: z.enum(['app', 'project']),
    projectId: z.string().optional(),
    name: z.string().min(1),
    arch: z.enum(['x86_64', 'aarch64', 'riscv64', 'arm']),
    kind: z.enum(['kernel', 'bios-firmware', 'disk-image', 'initrd']),
    path: z.string().min(1),
  }),
  z.object({
    id: z.string(),
    type: z.literal('EMULATOR_IMAGE_REMOVE'),
    scope: z.enum(['app', 'project']),
    projectId: z.string().optional(),
    imageId: z.string().min(1),
  }),
  z.object({
    id: z.string(),
    type: z.literal('SET_APP_SETTINGS'),
    defaultModel: z.string().optional(),
    executionMode: z.enum(['RESTRICTED', 'TRUSTED_HOST_EXECUTION']).optional(),
    sandboxBackend: z.string().optional(),
    sandboxConfig: SandboxConfigPatchSchema.optional(),
    emulatorProfiles: z.record(z.string(), EmulatorProfilePatchSchema).optional(),
    darkMode: z.boolean().optional(),
    roleModels: z.record(z.string(), z.string()).optional(),
    enabledFeatures: z.record(z.string(), z.boolean()).optional(),
    enabledSkills: z.record(z.string(), z.boolean()).optional(),
  }),
  z.object({
    id: z.string(),
    type: z.literal('SET_PROJECT_SETTINGS'),
    projectId: z.string(),
    defaultModel: z.string().nullable().optional(),
    executionMode: z.enum(['RESTRICTED', 'TRUSTED_HOST_EXECUTION']).nullable().optional(),
    sandboxBackend: z.string().nullable().optional(),
    sandboxConfig: ProjectSandboxConfigPatchSchema.optional(),
    emulatorProfiles: z.record(z.string(), EmulatorProfilePatchSchema.nullable()).optional(),
    roleModels: z.record(z.string(), z.string().nullable()).optional(),
    enabledFeatures: z.record(z.string(), z.boolean().nullable()).optional(),
    enabledSkills: z.record(z.string(), z.boolean().nullable()).optional(),
  }),
  z.object({ id: z.string(), type: z.literal('GET_EFFECTIVE_SETTINGS'), projectId: z.string() }),
]);

export type IpcRequest = z.infer<typeof IpcRequestSchema>;

export interface IpcResponse {
  id: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

interface ManagedSessionRecord {
  sessionId: string;
  projectId: string;
  role: 'conversation' | 'coordinator' | 'executor' | 'reviewer' | 'reporter';
  state: 'IDLE' | 'RUNNABLE' | 'RUNNING' | 'WAITING' | 'STOPPING' | 'CLOSED';
  archived: boolean;
  archivedAt?: number;
  modelId: string;
  modelSource: 'coordinator-auto' | 'explicit-override';
  modelRationale: string;
  ownershipEpoch: number;
  events: Array<{
    seq: number;
    kind: 'PROCEDURE' | 'MESSAGE' | 'TOOL' | 'ARTIFACT' | 'REVIEW' | 'STATE';
    title: string;
    summary: string;
    detail?: unknown;
    timestamp: number;
  }>;
}

export class BackendIpcHandler {
  private readonly onboarding: OnboardingManager;
  private readonly runtimes = new Map<string, { runtime: ProjectRuntime; store: SqliteStore; persistence: PersistenceWorker }>();
  private readonly clock = new RealClock();
  private readonly registry = new CapabilityRegistry();
  private readonly skillManager = new SkillManager(this.registry);
  private openAiApiKey: string | null = null;
  private selectedModel = 'gpt-4.1-mini';
  private appExecutionMode: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION' = 'RESTRICTED';
  private appSandboxBackend = 'auto';
  private appSandboxConfig = {
    backend: 'auto',
    allowNetwork: false,
    networkMode: 'none' as 'none' | 'bridge' | 'host' | 'allowlist',
    allowedHosts: '',
    dnsServers: '',
    timeoutMs: 30_000,
    memoryLimitMb: 1024,
    cpuLimit: 2,
    dockerImage: 'node:22-alpine',
    readOnlySkillsMount: true,
    wslDistro: '',
    chrootRootfs: '',
    sandboxieBoxPrefix: 'agent_idea_',
    vGpu: false,
    qemuArch: 'x86_64' as 'x86_64' | 'aarch64' | 'riscv64' | 'arm',
    qemuAccel: 'auto' as 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg',
  };
  private appEmulatorConfig: {
    profiles: Record<
      string,
      { defaultMachine: string; defaultAccel: 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg'; defaultMemoryMb: number; defaultImageId?: string }
    >;
    images: Array<{
      id: string;
      name: string;
      arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
      kind: 'kernel' | 'bios-firmware' | 'disk-image' | 'initrd';
      path: string;
      scope: 'app' | 'project';
    }>;
  } = {
    profiles: {
      x86_64: { defaultMachine: 'q35', defaultAccel: 'auto', defaultMemoryMb: 256 },
      aarch64: { defaultMachine: 'virt', defaultAccel: 'auto', defaultMemoryMb: 256 },
      riscv64: { defaultMachine: 'virt', defaultAccel: 'auto', defaultMemoryMb: 256 },
      arm: { defaultMachine: 'virt', defaultAccel: 'auto', defaultMemoryMb: 256 },
    },
    images: [],
  };
  private darkMode = false;
  private catalogCache: CatalogModelEntry[] = [];
  private roleModels = new Map<string, string>();
  private appEnabledFeatures: Record<string, boolean> = {};
  private appEnabledSkills: Record<string, boolean> = {};
  private projectSettingsOverrides = new Map<
    string,
    {
      defaultModel?: string;
      executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
      sandboxBackend?: string;
      sandboxConfig?: {
        backend?: string;
        allowNetwork?: boolean;
        networkMode?: 'none' | 'bridge' | 'host' | 'allowlist';
        allowedHosts?: string;
        dnsServers?: string;
        timeoutMs?: number;
        memoryLimitMb?: number;
        cpuLimit?: number;
        dockerImage?: string;
        readOnlySkillsMount?: boolean;
        wslDistro?: string;
        chrootRootfs?: string;
        sandboxieBoxPrefix?: string;
        vGpu?: boolean;
        qemuArch?: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
        qemuAccel?: 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg';
      };
      emulatorConfig?: {
        profiles?: Record<
          string,
          { defaultMachine?: string; defaultAccel?: 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg'; defaultMemoryMb?: number; defaultImageId?: string | null }
        >;
        images?: Array<{
          id: string;
          name: string;
          arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
          kind: 'kernel' | 'bios-firmware' | 'disk-image' | 'initrd';
          path: string;
          scope: 'app' | 'project';
        }>;
      };
      roleModels: Record<string, string>;
      enabledFeatures?: Record<string, boolean>;
      enabledSkills?: Record<string, boolean>;
    }
  >();
  private sessionModels = new Map<string, { modelId: string; rationale: string; source: string }>();
  private projectSessions = new Map<string, ManagedSessionRecord[]>();
  private readonly settingsPath: string;

  constructor(private readonly appDataRoot: string) {
    this.onboarding = new OnboardingManager(appDataRoot);
    this.settingsPath = join(appDataRoot, 'settings.json');
    registerCodexBuiltinFeatures(this.registry);
    this.loadPersistedSettings();
    try {
      this.skillManager.scanRoot(resolve(process.cwd(), 'fixtures/skills'), undefined, {
        scope: 'builtin',
        isBuiltin: true,
      });
    } catch {
      // Optional bundled skills root
    }
    try {
      this.skillManager.scanRoot(join(appDataRoot, 'skills'), undefined, {
        scope: 'app',
        isBuiltin: false,
      });
    } catch {
      // Optional app skills root
    }
  }

  private loadPersistedSettings(): void {
    if (!existsSync(this.settingsPath)) return;
    try {
      const raw = readFileSync(this.settingsPath, 'utf8');
      const parsed = JSON.parse(raw) as {
        selectedModel?: string;
        appExecutionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
        appSandboxBackend?: string;
        appSandboxConfig?: {
          backend?: string;
          allowNetwork?: boolean;
          timeoutMs?: number;
          memoryLimitMb?: number;
          cpuLimit?: number;
          dockerImage?: string;
          readOnlySkillsMount?: boolean;
        };
        appEmulatorConfig?: {
          profiles?: Record<
            string,
            {
              defaultMachine: string;
              defaultAccel: 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg';
              defaultMemoryMb: number;
              defaultImageId?: string;
            }
          >;
          images?: Array<{
            id: string;
            name: string;
            arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
            kind: 'kernel' | 'bios-firmware' | 'disk-image' | 'initrd';
            path: string;
            scope: 'app' | 'project';
          }>;
        };
        darkMode?: boolean;
        roleModels?: Record<string, string>;
        enabledFeatures?: Record<string, boolean>;
        enabledSkills?: Record<string, boolean>;
        projectSettingsOverrides?: Record<
          string,
          {
            defaultModel?: string;
            executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
            sandboxBackend?: string;
            sandboxConfig?: {
              backend?: string;
              allowNetwork?: boolean;
              timeoutMs?: number;
              memoryLimitMb?: number;
              cpuLimit?: number;
              dockerImage?: string;
              readOnlySkillsMount?: boolean;
            };
            roleModels: Record<string, string>;
            enabledFeatures?: Record<string, boolean>;
            enabledSkills?: Record<string, boolean>;
          }
        >;
        projectSessions?: Record<string, ManagedSessionRecord[]>;
      };
      if (parsed.selectedModel) this.selectedModel = parsed.selectedModel;
      if (parsed.appExecutionMode) this.appExecutionMode = parsed.appExecutionMode;
      if (parsed.appSandboxBackend) {
        this.appSandboxBackend = parsed.appSandboxBackend;
        this.appSandboxConfig.backend = parsed.appSandboxBackend;
      }
      if (parsed.appSandboxConfig) {
        this.appSandboxConfig = { ...this.appSandboxConfig, ...parsed.appSandboxConfig };
        this.appSandboxBackend = this.appSandboxConfig.backend;
      }
      if (parsed.appEmulatorConfig) {
        if (parsed.appEmulatorConfig.profiles) {
          this.appEmulatorConfig.profiles = {
            ...this.appEmulatorConfig.profiles,
            ...parsed.appEmulatorConfig.profiles,
          };
        }
        if (Array.isArray(parsed.appEmulatorConfig.images)) {
          this.appEmulatorConfig.images = parsed.appEmulatorConfig.images;
        }
      }
      if (typeof parsed.darkMode === 'boolean') this.darkMode = parsed.darkMode;
      if (parsed.enabledFeatures) {
        this.appEnabledFeatures = { ...parsed.enabledFeatures };
      }
      if (parsed.enabledSkills) {
        this.appEnabledSkills = { ...parsed.enabledSkills };
      }
      if (parsed.roleModels) {
        for (const [r, m] of Object.entries(parsed.roleModels)) {
          if (m) this.roleModels.set(r, m);
        }
      }
      if (parsed.projectSettingsOverrides) {
        for (const [pid, ov] of Object.entries(parsed.projectSettingsOverrides)) {
          this.projectSettingsOverrides.set(pid, {
            defaultModel: ov.defaultModel,
            executionMode: ov.executionMode,
            sandboxBackend: ov.sandboxBackend,
            sandboxConfig: ov.sandboxConfig ? { ...ov.sandboxConfig } : undefined,
            roleModels: ov.roleModels ?? {},
            enabledFeatures: ov.enabledFeatures ? { ...ov.enabledFeatures } : undefined,
            enabledSkills: ov.enabledSkills ? { ...ov.enabledSkills } : undefined,
          });
        }
      }
      if (parsed.projectSessions) {
        for (const [pid, list] of Object.entries(parsed.projectSessions)) {
          if (Array.isArray(list)) this.projectSessions.set(pid, list);
        }
      }
    } catch {
      // Ignore corrupt settings file
    }
  }

  private savePersistedSettings(): void {
    try {
      mkdirSync(this.appDataRoot, { recursive: true });
      const data = {
        selectedModel: this.selectedModel,
        appExecutionMode: this.appExecutionMode,
        appSandboxBackend: this.appSandboxBackend,
        appSandboxConfig: this.appSandboxConfig,
        appEmulatorConfig: this.appEmulatorConfig,
        darkMode: this.darkMode,
        roleModels: Object.fromEntries(this.roleModels.entries()),
        enabledFeatures: this.appEnabledFeatures,
        enabledSkills: this.appEnabledSkills,
        projectSettingsOverrides: Object.fromEntries(this.projectSettingsOverrides.entries()),
        projectSessions: Object.fromEntries(this.projectSessions.entries()),
      };
      writeFileSync(this.settingsPath, JSON.stringify(data, null, 2), 'utf8');
    } catch {
      // Best-effort persistence
    }
  }

  async handle(raw: unknown): Promise<IpcResponse> {
    const parsed = IpcRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return { id: 'unknown', ok: false, error: `INVALID_IPC_REQUEST:${parsed.error.message}` };
    }
    const req = parsed.data;

    try {
      switch (req.type) {
        case 'PROJECT_LIST':
          return {
            id: req.id,
            ok: true,
            data: this.onboarding.listProjects().map((p) => ({
              ...p,
              settingsOverride: this.projectSettingsOverrides.get(p.projectId) ?? { roleModels: {} },
            })),
          };
        case 'PROJECT_NEW': {
          const rec = this.onboarding.createNewProject(req.projectId, req.name, req.targetDir);
          this.ensureRuntime(rec.projectId, rec.dbPath);
          return { id: req.id, ok: true, data: rec };
        }
        case 'PROJECT_IMPORT_FOLDER': {
          const rec = this.onboarding.importLocalFolder(req.projectId, req.name, req.path);
          this.ensureRuntime(rec.projectId, rec.dbPath);
          return { id: req.id, ok: true, data: rec };
        }
        case 'PROJECT_IMPORT_GIT': {
          const rec = this.onboarding.importExistingGitRepo(req.projectId, req.name, req.path);
          this.ensureRuntime(rec.projectId, rec.dbPath);
          return { id: req.id, ok: true, data: rec };
        }
        case 'PROJECT_OPEN_FOLDER': {
          const result = this.onboarding.openProjectFolder(req.projectId, req.name, req.targetDir);
          this.ensureRuntime(result.project.projectId, result.project.dbPath);
          await this.ensureCoreSessions(result.project.projectId, result.action, result.deskSummary);
          this.savePersistedSettings();
          return {
            id: req.id,
            ok: true,
            data: {
              ...result,
              sessions: this.projectSessions.get(result.project.projectId) ?? [],
            },
          };
        }
        case 'PROJECT_REOPEN': {
          const rec = this.onboarding.reopenProject(req.projectId);
          this.ensureRuntime(rec.projectId, rec.dbPath);
          await this.ensureCoreSessions(rec.projectId, 'NEW', `Reopened project at ${rec.source.canonicalIdentity}.`);
          return {
            id: req.id,
            ok: true,
            data: {
              ...rec,
              effectiveSettings: this.getEffectiveSettings(rec.projectId),
              sessions: this.projectSessions.get(rec.projectId) ?? [],
            },
          };
        }
        case 'STATUS_SNAPSHOT': {
          const entry = this.runtimes.get(req.projectId);
          if (!entry) return { id: req.id, ok: false, error: 'PROJECT_RUNTIME_NOT_LOADED' };
          const state = entry.runtime.getState();
          const projRec = this.onboarding.getProject(req.projectId);
          return {
            id: req.id,
            ok: true,
            data: {
              ...entry.runtime.getStatusProjection(),
              executionMode: projRec?.executionMode ?? 'RESTRICTED',
              safetyEpoch: state.safetyEpoch,
              ownershipEpochs: state.ownershipEpochs,
              milestones: Object.values(state.milestones),
              checklistsFull: Object.values(state.checklists),
              attempts: Object.values(state.attempts),
              sessions: this.projectSessions.get(req.projectId) ?? [],
              budgetUsedTokens: entry.runtime.budget.getUsedTokens(req.projectId, 'WORK'),
              persistenceMetrics: entry.persistence.getMetrics(),
            },
          };
        }
        case 'SET_EXECUTION_MODE': {
          const rec = this.onboarding.setExecutionMode(req.projectId, req.executionMode);
          return {
            id: req.id,
            ok: true,
            data: { projectId: rec.projectId, executionMode: rec.executionMode },
          };
        }
        case 'CONTROL_STOP': {
          const entry = this.runtimes.get(req.projectId);
          if (!entry) return { id: req.id, ok: false, error: 'PROJECT_RUNTIME_NOT_LOADED' };
          await entry.runtime.admitStopControl(req.scopeId ?? '*');
          return { id: req.id, ok: true, data: { safetyEpoch: entry.runtime.getState().safetyEpoch } };
        }
        case 'CONTROL_RESUME': {
          const entry = this.runtimes.get(req.projectId);
          if (!entry) return { id: req.id, ok: false, error: 'PROJECT_RUNTIME_NOT_LOADED' };
          await entry.runtime.commitDurableMutation(
            `resume-${Date.now()}`,
            req.scopeId ?? '*',
            'SAFETY_RESUMED',
            'controller',
            { scopeId: req.scopeId ?? '*' },
          );
          return { id: req.id, ok: true, data: { safetyEpoch: entry.runtime.getState().safetyEpoch } };
        }
        case 'CHAT_SEND': {
          const entry = this.runtimes.get(req.projectId);
          if (!entry) return { id: req.id, ok: false, error: 'PROJECT_RUNTIME_NOT_LOADED' };
          const state = entry.runtime.getState();
          if (state.stoppedScopes.includes('*')) {
            return { id: req.id, ok: false, error: 'PROJECT_STOPPED_RESUME_REQUIRED' };
          }
          const proj = this.onboarding.getProject(req.projectId);
          const projection = entry.runtime.getStatusProjection();

          if (!this.openAiApiKey) {
            const autoResult = await this.runDeterministicTurnLifecycle(
              req.projectId,
              req.text,
              entry.runtime,
            );
            return {
              id: req.id,
              ok: true,
              data: {
                providerUsed: 'ScriptedTestProvider (Deterministic)',
                replyText: autoResult.replyText,
                steps: autoResult.steps,
                projection: entry.runtime.getStatusProjection(),
                sessions: this.projectSessions.get(req.projectId) ?? [],
              },
            };
          }

          const projOverride = this.projectSettingsOverrides.get(req.projectId);
          const effectiveFeatures = resolveEffectiveBuiltinFeatures(
            this.appEnabledFeatures,
            projOverride?.enabledFeatures,
          );
          const allowedBuiltins = effectiveFeatures.filter((f) => f.enabled);
          const allowedSkills = this.resolveSkillsList(req.projectId).filter((s) => s.enabled);
          const modelId =
            projOverride?.roleModels.conversation ??
            this.roleModels.get('conversation') ??
            projOverride?.defaultModel ??
            this.selectedModel;
          const composed = composeRolePrompt({
            role: 'conversation',
            contextEpoch: 1,
            ownershipEpoch: proj?.onboarding.ownershipEpoch ?? 1,
            generationVector: {},
            statusProjection: projection,
            latestTurn: req.text,
            availableBuiltinFeatures: allowedBuiltins,
            availableSkills: allowedSkills,
            attachments: req.attachments?.map((a, i) => ({
              id: `att-${i}`,
              filename: a.name,
              mimeType: a.mimeType,
              dataUrl: a.dataUrl,
              policyAllowedForOpenAI: true,
            })),
          });
          const provider = new OpenAIResponsesProvider({ apiKey: this.openAiApiKey });
          const liveSteps: Array<{ label: string; role: string; sessionId: string; status: 'done' | 'running' | 'failed' }> = [];
          const inputHistory: ModelTurnRequest['input'] = [...composed.suffixMessages];
          let replyText = '';
          let totalCachedTokens = 0;
          let totalInputTokens = 0;

          for (let round = 0; round < 6; round++) {
            let roundToolCalls: ToolCallItem[] = [];
            let roundText = '';
            for await (const ev of provider.runTurn(
              {
                model: modelId,
                instructions: composed.instructions,
                input: inputHistory,
                tools: composed.tools,
                promptCacheKey: composed.manifest.promptCacheKey,
                store: false,
              },
              new AbortController().signal,
            )) {
              if (ev.type === 'usage') {
                totalCachedTokens += ev.cachedTokens;
                totalInputTokens += ev.inputTokens;
              } else if (ev.type === 'completed') {
                roundText = ev.outputText;
                roundToolCalls = ev.toolCalls;
              } else if (ev.type === 'error') {
                return { id: req.id, ok: false, error: `${ev.code}: ${ev.message}` };
              }
            }

            if (roundToolCalls.length === 0) {
              replyText = roundText;
              break;
            }

            for (const call of roundToolCalls) {
              inputHistory.push({
                type: 'function_call',
                call_id: call.callId,
                name: call.name,
                arguments: call.argumentsJson,
              });
              const toolResult = await executeLiveToolCall(
                {
                  projectId: req.projectId,
                  workspaceRoot: proj?.source.managedWorkspaceRef ?? process.cwd(),
                  effectiveMode: projOverride?.executionMode ?? this.appExecutionMode,
                  runtime: entry.runtime,
                  registry: this.registry,
                  skillManager: this.skillManager,
                  clock: this.clock,
                },
                call,
              );
              liveSteps.push({
                label: `${call.name}`,
                role: 'conversation',
                sessionId: `conv-${req.projectId}`,
                status: toolResult.ok ? 'done' : 'failed',
              });
              this.recordSessionEvent(req.projectId, `conv-${req.projectId}`, {
                kind: 'TOOL',
                title: `Tool Call: ${call.name}`,
                summary: toolResult.summary,
                detail: { args: call.parsedArguments, ok: toolResult.ok },
              });
              inputHistory.push({
                type: 'function_call_output',
                call_id: call.callId,
                output: toolResult.output,
              });
            }
            if (roundText) replyText = roundText;
          }

          this.recordSessionEvent(req.projectId, `conv-${req.projectId}`, {
            kind: 'MESSAGE',
            title: 'Front Desk Turn (OpenAI Live)',
            summary: `Processed prompt (${req.text.slice(0, 60)}) via ${modelId} [cache: ${totalCachedTokens}/${totalInputTokens} tok]`,
            detail: {
              modelId,
              promptCacheKey: composed.manifest.promptCacheKey,
              cachedTokens: totalCachedTokens,
              inputTokens: totalInputTokens,
              replyPreview: replyText.slice(0, 120),
            },
          });
          return {
            id: req.id,
            ok: true,
            data: {
              providerUsed: `OpenAIResponsesProvider (${modelId})`,
              replyText: replyText || '(No text output)',
              steps:
                liveSteps.length > 0
                  ? liveSteps
                  : [
                      {
                        label: `Front Desk (${modelId})`,
                        role: 'conversation',
                        sessionId: `conv-${req.projectId}`,
                        status: 'done',
                      },
                    ],
              projection,
              sessions: this.projectSessions.get(req.projectId) ?? [],
            },
          };
        }
        case 'GET_CAPABILITIES': {
          const projOverride = req.projectId ? this.projectSettingsOverrides.get(req.projectId) : undefined;
          const resolvedBuiltins = resolveEffectiveBuiltinFeatures(
            this.appEnabledFeatures,
            projOverride?.enabledFeatures,
          );
          const featureMap = new Map(resolvedBuiltins.map((f) => [f.id, f]));
          const resolvedSkills = this.resolveSkillsList(req.projectId);
          const skillMap = new Map(resolvedSkills.map((s) => [s.id, s]));
          const capabilities = this.registry.list(req.projectId).map((cap) => {
            const bf = featureMap.get(cap.id);
            if (bf) {
              return {
                ...cap,
                availability: bf.enabled ? 'available' : 'disabled',
              };
            }
            const sk = skillMap.get(cap.id);
            if (sk) {
              return {
                ...cap,
                availability: sk.enabled ? 'available' : 'disabled',
              };
            }
            return cap;
          });
          return {
            id: req.id,
            ok: true,
            data: {
              catalogRevision: this.registry.getCatalogRevision(),
              capabilities,
              sandboxCapabilities: detectSystemSandbox(),
            },
          };
        }
        case 'SKILL_LIST': {
          return {
            id: req.id,
            ok: true,
            data: { skills: this.resolveSkillsList(req.projectId) },
          };
        }
        case 'SKILL_UPSERT': {
          const rootDir =
            req.scope === 'project' && req.projectId
              ? join(this.appDataRoot, 'project-skills', req.projectId)
              : join(this.appDataRoot, 'skills');
          this.skillManager.upsertSkill(
            rootDir,
            {
              name: req.name,
              description: req.description,
              instructionsBody: req.instructionsBody,
            },
            { scope: req.scope, projectId: req.scope === 'project' ? req.projectId : undefined },
          );
          return {
            id: req.id,
            ok: true,
            data: { skills: this.resolveSkillsList(req.projectId) },
          };
        }
        case 'SKILL_INSTALL': {
          const rootDir =
            req.scope === 'project' && req.projectId
              ? join(this.appDataRoot, 'project-skills', req.projectId)
              : join(this.appDataRoot, 'skills');
          this.skillManager.installFromFolder(req.sourcePath, rootDir, {
            scope: req.scope,
            projectId: req.scope === 'project' ? req.projectId : undefined,
          });
          return {
            id: req.id,
            ok: true,
            data: { skills: this.resolveSkillsList(req.projectId) },
          };
        }
        case 'SKILL_REMOVE': {
          this.skillManager.removeSkill(req.skillId);
          return {
            id: req.id,
            ok: true,
            data: { skills: this.resolveSkillsList(req.projectId) },
          };
        }
        case 'GET_BUILTIN_FEATURES': {
          const projOverride = req.projectId ? this.projectSettingsOverrides.get(req.projectId) : undefined;
          return {
            id: req.id,
            ok: true,
            data: {
              features: resolveEffectiveBuiltinFeatures(
                this.appEnabledFeatures,
                projOverride?.enabledFeatures,
              ),
            },
          };
        }
        case 'EMULATOR_DETECT': {
          return {
            id: req.id,
            ok: true,
            data: detectEmulatorCapabilities(),
          };
        }
        case 'EMULATOR_RUN': {
          const proj = this.onboarding.getProject(req.projectId);
          if (!proj) return { id: req.id, ok: false, error: `PROJECT_NOT_FOUND:${req.projectId}` };
          const projOverride = this.projectSettingsOverrides.get(req.projectId);
          const resolved = resolveEffectiveBuiltinFeatures(
            this.appEnabledFeatures,
            projOverride?.enabledFeatures,
          );
          const emuFeat = resolved.find((f) => f.id === 'builtin:qemu_emulator');
          if (!emuFeat?.enabled) {
            return { id: req.id, ok: false, error: 'FEATURE_DISALLOWED:builtin:qemu_emulator' };
          }
          const effectiveMode = projOverride?.executionMode ?? this.appExecutionMode;
          const res = runFirmwareInQemuSandbox(
            {
              projectId: req.projectId,
              preferredSandboxBackend: (projOverride?.sandboxBackend ?? this.appSandboxBackend) as 'auto',
              role: 'executor',
              executionMode: effectiveMode,
              workspaceRoot: proj.source.managedWorkspaceRef,
              readOnlySkillRoots: this.skillManager.getApprovedSkillRoots(req.projectId),
              writable: true,
              fenceValid: true,
            },
            {
              arch: req.arch,
              accel: req.accel,
              machine: req.machine,
              memoryMb: req.memoryMb,
              kernelPath: req.kernelPath,
              biosOrFirmwarePath: req.biosOrFirmwarePath,
              initrdPath: req.initrdPath,
              drivePath: req.drivePath,
              appendArgs: req.appendArgs,
              timeoutMs: req.timeoutMs,
            },
          );
          return { id: req.id, ok: true, data: res };
        }
        case 'EMULATOR_IMAGE_ADD': {
          const img = {
            id: `img-${this.clock.now()}`,
            name: req.name.trim(),
            arch: req.arch,
            kind: req.kind,
            path: req.path.trim(),
            scope: req.scope,
          };
          if (req.scope === 'project' && req.projectId) {
            const cur = this.projectSettingsOverrides.get(req.projectId) ?? { roleModels: {} };
            cur.emulatorConfig = cur.emulatorConfig ?? {};
            cur.emulatorConfig.images = [...(cur.emulatorConfig.images ?? []), img];
            this.projectSettingsOverrides.set(req.projectId, cur);
          } else {
            this.appEmulatorConfig.images.push(img);
          }
          this.savePersistedSettings();
          return {
            id: req.id,
            ok: true,
            data: req.projectId ? this.getEffectiveSettings(req.projectId) : { emulatorConfig: this.appEmulatorConfig },
          };
        }
        case 'EMULATOR_IMAGE_REMOVE': {
          if (req.scope === 'project' && req.projectId) {
            const cur = this.projectSettingsOverrides.get(req.projectId);
            if (cur?.emulatorConfig?.images) {
              cur.emulatorConfig.images = cur.emulatorConfig.images.filter((i) => i.id !== req.imageId);
            }
          } else {
            this.appEmulatorConfig.images = this.appEmulatorConfig.images.filter((i) => i.id !== req.imageId);
          }
          this.savePersistedSettings();
          return {
            id: req.id,
            ok: true,
            data: req.projectId ? this.getEffectiveSettings(req.projectId) : { emulatorConfig: this.appEmulatorConfig },
          };
        }
        case 'GET_APP_SETTINGS': {
          return {
            id: req.id,
            ok: true,
            data: {
              defaultModel: this.selectedModel,
              executionMode: this.appExecutionMode,
              sandboxBackend: this.appSandboxBackend,
              sandboxConfig: this.appSandboxConfig,
              sandboxCapabilities: detectSystemSandbox(),
              emulatorConfig: this.appEmulatorConfig,
              emulatorCapabilities: detectEmulatorCapabilities(),
              darkMode: this.darkMode,
              roleModels: Object.fromEntries(this.roleModels.entries()),
              enabledFeatures: this.appEnabledFeatures,
              enabledSkills: this.appEnabledSkills,
              builtinFeatures: resolveEffectiveBuiltinFeatures(this.appEnabledFeatures),
              skills: this.resolveSkillsList(),
            },
          };
        }
        case 'SET_APP_SETTINGS': {
          if (req.defaultModel) this.selectedModel = req.defaultModel;
          if (req.executionMode) this.appExecutionMode = req.executionMode;
          if (req.sandboxBackend) {
            this.appSandboxBackend = req.sandboxBackend;
            this.appSandboxConfig.backend = req.sandboxBackend;
          }
          if (req.sandboxConfig) {
            this.appSandboxConfig = { ...this.appSandboxConfig, ...req.sandboxConfig };
            this.appSandboxBackend = this.appSandboxConfig.backend;
          }
          if (req.emulatorProfiles) {
            for (const [arch, patch] of Object.entries(req.emulatorProfiles)) {
              const curProf = this.appEmulatorConfig.profiles[arch] ?? {
                defaultMachine: arch === 'x86_64' ? 'q35' : 'virt',
                defaultAccel: 'auto' as const,
                defaultMemoryMb: 256,
              };
              const nextDefaultImg =
                patch.defaultImageId === null
                  ? undefined
                  : (patch.defaultImageId ?? curProf.defaultImageId);
              this.appEmulatorConfig.profiles[arch] = {
                defaultMachine: patch.defaultMachine ?? curProf.defaultMachine,
                defaultAccel: patch.defaultAccel ?? curProf.defaultAccel,
                defaultMemoryMb: patch.defaultMemoryMb ?? curProf.defaultMemoryMb,
                defaultImageId: nextDefaultImg,
              };
            }
          }
          if (typeof req.darkMode === 'boolean') this.darkMode = req.darkMode;
          if (req.roleModels) {
            for (const [r, m] of Object.entries(req.roleModels)) {
              if (m) this.roleModels.set(r, m);
              else this.roleModels.delete(r);
            }
          }
          if (req.enabledFeatures) {
            for (const [fid, val] of Object.entries(req.enabledFeatures)) {
              this.appEnabledFeatures[fid] = val;
            }
          }
          if (req.enabledSkills) {
            for (const [sid, val] of Object.entries(req.enabledSkills)) {
              this.appEnabledSkills[sid] = val;
            }
          }
          this.savePersistedSettings();
          return {
            id: req.id,
            ok: true,
            data: {
              defaultModel: this.selectedModel,
              executionMode: this.appExecutionMode,
              sandboxBackend: this.appSandboxBackend,
              sandboxConfig: this.appSandboxConfig,
              sandboxCapabilities: detectSystemSandbox(),
              emulatorConfig: this.appEmulatorConfig,
              emulatorCapabilities: detectEmulatorCapabilities(),
              darkMode: this.darkMode,
              roleModels: Object.fromEntries(this.roleModels.entries()),
              enabledFeatures: this.appEnabledFeatures,
              enabledSkills: this.appEnabledSkills,
              builtinFeatures: resolveEffectiveBuiltinFeatures(this.appEnabledFeatures),
              skills: this.resolveSkillsList(),
            },
          };
        }
        case 'SET_PROJECT_SETTINGS': {
          const cur = this.projectSettingsOverrides.get(req.projectId) ?? { roleModels: {} };
          if (req.defaultModel === null) delete cur.defaultModel;
          else if (req.defaultModel !== undefined) cur.defaultModel = req.defaultModel;

          if (req.executionMode === null) {
            delete cur.executionMode;
            this.onboarding.setExecutionMode(req.projectId, this.appExecutionMode);
          } else if (req.executionMode !== undefined) {
            cur.executionMode = req.executionMode;
            this.onboarding.setExecutionMode(req.projectId, req.executionMode);
          }

          if (req.sandboxBackend === null || req.sandboxBackend === '') {
            delete cur.sandboxBackend;
            if (cur.sandboxConfig) delete cur.sandboxConfig.backend;
          } else if (req.sandboxBackend !== undefined) {
            cur.sandboxBackend = req.sandboxBackend;
            cur.sandboxConfig = cur.sandboxConfig ?? {};
            cur.sandboxConfig.backend = req.sandboxBackend;
          }

          if (req.sandboxConfig) {
            cur.sandboxConfig = cur.sandboxConfig ?? {};
            for (const [k, v] of Object.entries(req.sandboxConfig)) {
              const key = k as keyof NonNullable<typeof cur.sandboxConfig>;
              if (v === null || v === '') {
                delete cur.sandboxConfig[key];
              } else if (v !== undefined) {
                (cur.sandboxConfig as Record<string, unknown>)[key] = v;
              }
            }
            if (cur.sandboxConfig.backend) cur.sandboxBackend = cur.sandboxConfig.backend;
            else delete cur.sandboxBackend;
          }

          if (req.roleModels) {
            for (const [r, m] of Object.entries(req.roleModels)) {
              if (m === null || m === '') delete cur.roleModels[r];
              else cur.roleModels[r] = m;
            }
          }
          if (req.enabledFeatures) {
            cur.enabledFeatures = cur.enabledFeatures ?? {};
            for (const [fid, val] of Object.entries(req.enabledFeatures)) {
              if (val === null) delete cur.enabledFeatures[fid];
              else cur.enabledFeatures[fid] = val;
            }
          }
          if (req.enabledSkills) {
            cur.enabledSkills = cur.enabledSkills ?? {};
            for (const [sid, val] of Object.entries(req.enabledSkills)) {
              if (val === null) delete cur.enabledSkills[sid];
              else cur.enabledSkills[sid] = val;
            }
          }
          if (req.emulatorProfiles) {
            cur.emulatorConfig = cur.emulatorConfig ?? {};
            cur.emulatorConfig.profiles = cur.emulatorConfig.profiles ?? {};
            for (const [arch, patch] of Object.entries(req.emulatorProfiles)) {
              if (patch === null) {
                delete cur.emulatorConfig.profiles[arch];
              } else {
                cur.emulatorConfig.profiles[arch] = {
                  ...(cur.emulatorConfig.profiles[arch] ?? {}),
                  ...patch,
                };
              }
            }
          }
          this.projectSettingsOverrides.set(req.projectId, cur);
          this.savePersistedSettings();
          return {
            id: req.id,
            ok: true,
            data: this.getEffectiveSettings(req.projectId),
          };
        }
        case 'GET_EFFECTIVE_SETTINGS': {
          return {
            id: req.id,
            ok: true,
            data: this.getEffectiveSettings(req.projectId),
          };
        }
        case 'SET_OPENAI_API_KEY': {
          this.openAiApiKey = req.apiKey.trim();
          if (req.model) this.selectedModel = req.model;
          const fetched = await fetchOpenAIModelCatalog(this.openAiApiKey);
          this.catalogCache = fetched.models;
          this.savePersistedSettings();
          // Never return the raw API key to renderer
          return {
            id: req.id,
            ok: true,
            data: {
              configured: true,
              providerMode: 'OpenAIResponsesProvider (Live)',
              model: this.selectedModel,
              models: this.catalogCache,
              fromLiveApi: fetched.fromLiveApi,
              catalogError: fetched.error,
            },
          };
        }
        case 'CLEAR_OPENAI_API_KEY': {
          this.openAiApiKey = null;
          return {
            id: req.id,
            ok: true,
            data: {
              configured: false,
              providerMode: 'ScriptedTestProvider (Deterministic)',
              model: this.selectedModel,
            },
          };
        }
        case 'GET_PROVIDER_STATUS': {
          return {
            id: req.id,
            ok: true,
            data: {
              configured: this.openAiApiKey !== null,
              providerMode: this.openAiApiKey
                ? 'OpenAIResponsesProvider (Live)'
                : 'ScriptedTestProvider (Deterministic)',
              model: this.selectedModel,
            },
          };
        }
        case 'TEST_OPENAI_CONNECTION': {
          if (!this.openAiApiKey) {
            return { id: req.id, ok: false, error: 'OPENAI_API_KEY_NOT_CONFIGURED' };
          }
          const catalogRes = await fetchOpenAIModelCatalog(this.openAiApiKey);
          if (!catalogRes.fromLiveApi) {
            return {
              id: req.id,
              ok: false,
              error: `OPENAI_AUTH_CHECK_FAILED:${catalogRes.error ?? 'NO_MODELS'}`,
            };
          }
          this.catalogCache = catalogRes.models;
          return {
            id: req.id,
            ok: true,
            data: {
              connected: true,
              model: req.model ?? this.selectedModel,
              catalogCount: catalogRes.models.length,
            },
          };
        }
        case 'GET_MODEL_CATALOG': {
          if (req.refresh || this.catalogCache.length === 0) {
            const fetched = await fetchOpenAIModelCatalog(this.openAiApiKey);
            this.catalogCache = fetched.models;
            return {
              id: req.id,
              ok: true,
              data: {
                models: this.catalogCache,
                fromLiveApi: fetched.fromLiveApi,
                error: fetched.error,
              },
            };
          }
          return {
            id: req.id,
            ok: true,
            data: { models: this.catalogCache, fromLiveApi: this.openAiApiKey !== null },
          };
        }
        case 'SET_ROLE_MODEL': {
          if (req.modelId) this.roleModels.set(req.role, req.modelId);
          else this.roleModels.delete(req.role);
          this.savePersistedSettings();
          return { id: req.id, ok: true, data: { role: req.role, modelId: req.modelId } };
        }
        case 'SET_SESSION_MODEL': {
          const key = `${req.projectId}:${req.sessionId}`;
          const info = {
            modelId: req.modelId,
            source: 'explicit-override',
            rationale: `User/session override set to ${req.modelId}`,
          };
          this.sessionModels.set(key, info);
          const list = this.projectSessions.get(req.projectId);
          const sess = list?.find((s) => s.sessionId === req.sessionId);
          if (sess) {
            sess.modelId = req.modelId;
            sess.modelSource = 'explicit-override';
            sess.modelRationale = info.rationale;
            this.recordSessionEvent(req.projectId, req.sessionId, {
              kind: 'STATE',
              title: 'Session Model Overridden',
              summary: info.rationale,
              detail: { modelId: req.modelId },
            });
          }
          this.savePersistedSettings();
          return { id: req.id, ok: true, data: { sessionId: req.sessionId, ...info } };
        }
        case 'OPEN_SESSION_WITH_AUTO_MODEL': {
          if (this.catalogCache.length === 0) {
            const fetched = await fetchOpenAIModelCatalog(this.openAiApiKey);
            this.catalogCache = fetched.models;
          }
          const key = `${req.projectId}:${req.sessionId}`;
          const existing = this.sessionModels.get(key);
          const projOverride = this.projectSettingsOverrides.get(req.projectId);
          const roleOverride = projOverride?.roleModels[req.role] ?? this.roleModels.get(req.role);
          const decision = selectModelFromCatalog(this.catalogCache, {
            role: req.role,
            riskTier: req.riskTier,
            specialization: req.specialization,
            requiresMultimodal: req.requiresMultimodal,
            explicitOverride: existing?.modelId ?? roleOverride,
          });
          this.sessionModels.set(key, {
            modelId: decision.modelId,
            source: decision.source,
            rationale: decision.rationale,
          });
          return { id: req.id, ok: true, data: { sessionId: req.sessionId, ...decision } };
        }
        default: {
          const exhaustive: never = req;
          return { id: 'unknown', ok: false, error: `UNHANDLED_IPC_REQUEST:${JSON.stringify(exhaustive)}` };
        }
      }
    } catch (err) {
      return {
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : 'BACKEND_IPC_ERROR',
      };
    }
  }

  private async ensureCoreSessions(
    projectId: string,
    action: 'NEW' | 'IMPORT_GIT' | 'IMPORT_FOLDER',
    deskSummary: string,
  ): Promise<void> {
    if (this.catalogCache.length === 0) {
      const fetched = await fetchOpenAIModelCatalog(this.openAiApiKey);
      this.catalogCache = fetched.models;
    }
    const existing = this.projectSessions.get(projectId) ?? [];
    if (existing.length > 0) return;

    const projOverride = this.projectSettingsOverrides.get(projectId);
    const convDecision = selectModelFromCatalog(this.catalogCache, {
      role: 'conversation',
      riskTier: 'LOW',
      explicitOverride: projOverride?.roleModels.conversation ?? this.roleModels.get('conversation'),
    });
    const coordDecision = selectModelFromCatalog(this.catalogCache, {
      role: 'coordinator',
      riskTier: 'HIGH_ASSURANCE',
      explicitOverride: projOverride?.roleModels.coordinator ?? this.roleModels.get('coordinator'),
    });

    const now = this.clock.now();
    const convSession: ManagedSessionRecord = {
      sessionId: `conv-${projectId}`,
      projectId,
      role: 'conversation',
      state: 'IDLE',
      archived: false,
      modelId: convDecision.modelId,
      modelSource: convDecision.source,
      modelRationale: convDecision.rationale,
      ownershipEpoch: 1,
      events: [
        {
          seq: 1,
          kind: 'PROCEDURE',
          title: 'Front Desk Intake Initialized',
          summary: deskSummary,
          detail: { action, model: convDecision.modelId },
          timestamp: now,
        },
      ],
    };

    const coordSession: ManagedSessionRecord = {
      sessionId: `coord-${projectId}`,
      projectId,
      role: 'coordinator',
      state: 'IDLE',
      archived: false,
      modelId: coordDecision.modelId,
      modelSource: coordDecision.source,
      modelRationale: coordDecision.rationale,
      ownershipEpoch: 1,
      events: [
        {
          seq: 1,
          kind: 'STATE',
          title: 'Coordinator Ownership Established',
          summary: `Persistent semantic owner bound (ownershipEpoch=1, action=${action})`,
          detail: { model: coordDecision.modelId },
          timestamp: now,
        },
      ],
    };

    this.projectSessions.set(projectId, [convSession, coordSession]);
  }

  private async runDeterministicTurnLifecycle(
    projectId: string,
    text: string,
    runtime: ProjectRuntime,
  ): Promise<{
    replyText: string;
    steps: Array<{ label: string; role: string; sessionId: string; status: 'done' }>;
  }> {
    const seqNum = (this.projectSessions.get(projectId)?.length ?? 0) + 1;
    const chkId = `chk-${seqNum}`;
    const projOverride = this.projectSettingsOverrides.get(projectId);

    this.recordSessionEvent(projectId, `conv-${projectId}`, {
      kind: 'PROCEDURE',
      title: 'Intake Clause Parsed',
      summary: `Classified user request "${text.slice(0, 60)}" as actionable REQUIREMENT`,
    });

    await runtime.assignScopeOwner('wg-main', `coord-${projectId}`);
    await runtime.commitDurableMutation(`mut-${chkId}`, 'wg-main', 'CHECKLIST_COMMITTED', 'controller', {
      checklist: {
        id: chkId,
        subject: text.slice(0, 60),
        reasonId: `prompt-${seqNum}`,
        generation: 1,
        state: 'DONE',
      },
    });

    // Automatically spawn scoped Executor, Reviewer, and Reporter sessions, then archive upon completion
    const execDecision = selectModelFromCatalog(this.catalogCache, {
      role: 'executor',
      riskTier: 'STANDARD',
      explicitOverride: projOverride?.roleModels.executor ?? this.roleModels.get('executor'),
    });
    const revDecision = selectModelFromCatalog(this.catalogCache, {
      role: 'reviewer',
      riskTier: 'HIGH_ASSURANCE',
      explicitOverride: projOverride?.roleModels.reviewer ?? this.roleModels.get('reviewer'),
    });
    const now = this.clock.now();
    const list = this.projectSessions.get(projectId) ?? [];

    const execId = `exec-${seqNum}`;
    const revId = `rev-${seqNum}`;
    list.push(
      {
        sessionId: execId,
        projectId,
        role: 'executor',
        state: 'CLOSED',
        archived: true,
        archivedAt: now + 2,
        modelId: execDecision.modelId,
        modelSource: execDecision.source,
        modelRationale: execDecision.rationale,
        ownershipEpoch: 1,
        events: [
          { seq: 1, kind: 'STATE', title: 'Assigned by Coordinator', summary: `Milestone for ${chkId}`, timestamp: now },
          { seq: 2, kind: 'PROCEDURE', title: 'Executed & Submitted HANDOFF', summary: 'Completed scoped work and submitted HANDOFF', timestamp: now + 1 },
          { seq: 3, kind: 'STATE', title: 'Session Archived', summary: 'Completed and automatically archived', timestamp: now + 2 },
        ],
      },
      {
        sessionId: revId,
        projectId,
        role: 'reviewer',
        state: 'CLOSED',
        archived: true,
        archivedAt: now + 3,
        modelId: revDecision.modelId,
        modelSource: revDecision.source,
        modelRationale: revDecision.rationale,
        ownershipEpoch: 1,
        events: [
          { seq: 1, kind: 'REVIEW', title: 'Independent RESULT Review', summary: `Verdict: PASS for ${chkId}`, timestamp: now + 2 },
          { seq: 2, kind: 'STATE', title: 'Session Archived', summary: 'Review complete; automatically archived', timestamp: now + 3 },
        ],
      },
    );
    this.projectSessions.set(projectId, list);

    return {
      replyText: `Completed **${text.slice(0, 60)}**.\n\n- Elaborated checklist \`${chkId}\` under \`coord-${projectId}\`\n- Executed scoped work in \`${execId}\` and archived session\n- Independent \`RESULT\` review passed in \`${revId}\` and archived session`,
      steps: [
        { label: `Intake parsed (${chkId})`, role: 'conversation', sessionId: `conv-${projectId}`, status: 'done' },
        { label: `Executed & HANDOFF`, role: 'executor', sessionId: execId, status: 'done' },
        { label: `Independent Review PASS`, role: 'reviewer', sessionId: revId, status: 'done' },
      ],
    };
  }

  private recordSessionEvent(
    projectId: string,
    sessionId: string,
    ev: {
      kind: 'PROCEDURE' | 'MESSAGE' | 'TOOL' | 'ARTIFACT' | 'REVIEW' | 'STATE';
      title: string;
      summary: string;
      detail?: unknown;
    },
  ): void {
    const list = this.projectSessions.get(projectId);
    const sess = list?.find((s) => s.sessionId === sessionId);
    if (!sess) return;
    sess.events.push({
      seq: sess.events.length + 1,
      ...ev,
      timestamp: this.clock.now(),
    });
  }

  private resolveSkillsList(projectId?: string) {
    if (projectId) {
      try {
        this.skillManager.scanRoot(join(this.appDataRoot, 'project-skills', projectId), projectId, {
          scope: 'project',
          isBuiltin: false,
        });
      } catch {
        // Optional project skills root
      }
    }
    const ov = projectId ? this.projectSettingsOverrides.get(projectId) : undefined;
    return this.skillManager.listSkills(projectId).map((sk) => {
      const hasOverride =
        ov?.enabledSkills && Object.prototype.hasOwnProperty.call(ov.enabledSkills, sk.id);
      const appVal = this.appEnabledSkills[sk.id] ?? true;
      const enabled = hasOverride ? Boolean(ov!.enabledSkills![sk.id]) : appVal;
      return {
        ...sk,
        enabled,
        policySource: hasOverride ? ('project-override' as const) : ('app-default' as const),
      };
    });
  }

  private getEffectiveSettings(projectId: string) {
    const ov = this.projectSettingsOverrides.get(projectId) ?? { roleModels: {} };
    const effectiveRoleModels: Record<string, string> = {};
    for (const [r, m] of this.roleModels.entries()) effectiveRoleModels[r] = m;
    for (const [r, m] of Object.entries(ov.roleModels)) effectiveRoleModels[r] = m;
    const builtinFeatures = resolveEffectiveBuiltinFeatures(this.appEnabledFeatures, ov.enabledFeatures);
    const effectiveFeatures: Record<string, boolean> = {};
    for (const bf of builtinFeatures) effectiveFeatures[bf.id] = bf.enabled;
    return {
      projectId,
      appDefaults: {
        defaultModel: this.selectedModel,
        executionMode: this.appExecutionMode,
        sandboxBackend: this.appSandboxBackend,
        sandboxConfig: this.appSandboxConfig,
        emulatorConfig: this.appEmulatorConfig,
        roleModels: Object.fromEntries(this.roleModels.entries()),
        enabledFeatures: this.appEnabledFeatures,
      },
      projectOverrides: ov,
      effective: {
        defaultModel: ov.defaultModel ?? this.selectedModel,
        executionMode: ov.executionMode ?? this.appExecutionMode,
        sandboxBackend: ov.sandboxConfig?.backend ?? ov.sandboxBackend ?? this.appSandboxBackend,
        sandboxConfig: {
          ...this.appSandboxConfig,
          ...(ov.sandboxConfig ?? {}),
        },
        emulatorImages: [...this.appEmulatorConfig.images, ...(ov.emulatorConfig?.images ?? [])],
        roleModels: effectiveRoleModels,
        enabledFeatures: effectiveFeatures,
      },
      builtinFeatures,
    };
  }

  private ensureRuntime(projectId: string, dbPath: string): void {
    if (this.runtimes.has(projectId)) return;
    const store = new SqliteStore(dbPath);
    const persistence = new PersistenceWorker(store, this.clock);
    const runtime = RecoveryManager.recover(
      projectId,
      `epoch-${this.clock.now()}`,
      this.clock,
      store,
      persistence,
      new FakeEffectAdapter(),
      {
        applicationMaxTokens: 1_000_000,
        projectMaxTokens: 500_000,
        workGroupMaxTokens: 200_000,
        executionMaxTokens: 50_000,
        controlReservedTokens: 50_000,
      },
    );
    this.runtimes.set(projectId, { runtime, store, persistence });
  }

  shutdown(): void {
    for (const entry of this.runtimes.values()) {
      entry.persistence.flush();
      entry.store.close();
    }
    this.runtimes.clear();
  }
}

export function startInheritedIpcServer(appDataRoot: string): void {
  const handler = new BackendIpcHandler(appDataRoot);
  if (typeof process.send === 'function') {
    process.on('message', (msg: unknown) => {
      void handler.handle(msg).then((res) => {
        process.send?.(res);
      });
    });
  }
  process.on('SIGTERM', () => {
    handler.shutdown();
    process.exit(0);
  });
}
