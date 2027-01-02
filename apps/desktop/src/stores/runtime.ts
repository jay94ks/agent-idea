import { defineStore } from 'pinia';
import { translate, type UiLocale } from '../i18n';
import { isDecisionKind } from '../utils/interactive-widgets';
import type {
  ActiveDetailTarget,
  ApiProvider,
  AdvancedDeckTab,
  BuiltinFeatureEntry,
  CatalogModelEntry,
  ChatAttachment,
  ChatItem,
  ChatStepSummary,
  ChecklistInspectItem,
  DecisionResponse,
  DeliverableAssetPreview,
  DeliverableDiscoveryResult,
  DeliverableVerificationResult,
  VerificationProfileKind,
  DetailTabKind,
  EmulatorCapabilitiesState,
  EmulatorConfigState,
  EmulatorProfileState,
  ExplorerSession,
  ExplorerState,
  InspectorChatMessage,
  InspectorEscalationRecord,
  InspectorHealthSnapshot,
  InspectorSessionMeta,
  InteractiveUiWidget,
  InteractiveWidgetAction,
  MdiTab,
  MdiTabGroup,
  MdiTabKind,
  MemorySummaryState,
  MethodologyCatalogEntry,
  MilestoneInspectItem,
  ProjectSettingsOverride,
  ProjectUiState,
  ReportLanguageSetting,
  RuntimeInternalSnapshot,
  SandboxConfigState,
  SessionTimelineEntry,
  SessionTimelineEvent,
  SkillCatalogEntry,
  WorkspaceViewMode,
} from '../types/runtime';

export * from '../types/runtime';

export const providerLabels = { openai: 'OpenAI', anthropic: 'Anthropic', xai: 'xAI' } as const;

export function modelProvider(id: string, entry?: CatalogModelEntry): ApiProvider {
  if (entry?.provider) return entry.provider;
  if (/^grok-/i.test(id) || entry?.ownedBy?.toLowerCase() === 'xai') return 'xai';
  if (/^claude-/i.test(id) || entry?.ownedBy?.toLowerCase() === 'anthropic') return 'anthropic';
  return 'openai';
}

interface ProviderStatus {
  configured?: boolean;
  providers?: Partial<Record<ApiProvider, boolean>>;
  providerMode?: string;
  model?: string;
  roleModels?: Record<string, string>;
  models?: CatalogModelEntry[];
  fromLiveApi?: boolean;
  storageKind?: 'safeStorage' | 'local-encrypted' | 'ephemeral';
  catalogError?: string;
}

// Keep plaintext out of reactive state, devtools action arguments and UI control snapshots.
export async function providerCommand(provider: ApiProvider, action: 'save' | 'clear' | 'test', apiKey?: string) {
  const store = useRuntimeStore();
  const send = getBridgeApi()?.sendCommand;
  if (store.providerBusy) return;
  const name = provider.toUpperCase();
  const command = { save: `SET_${name}_API_KEY`, clear: `CLEAR_${name}_API_KEY`, test: `TEST_${name}_CONNECTION` };
  store.providerBusy = provider;
  store.providerFeedback[provider] = '';
  try {
    if (!send) throw new Error('IPC_REQUIRED');
    const result = await send({
      id: `provider-${provider}-${Date.now()}`,
      type: command[action],
      ...(action === 'save' ? { apiKey: apiKey?.trim() } : {}),
    });
    if (!result.ok) throw new Error('PROVIDER_COMMAND_FAILED');
    const data = (result.data ?? {}) as ProviderStatus;
    if (action !== 'test') store.applyProviderStatus(data);
    if (action === 'save' && data.storageKind) store.storageKind = data.storageKind;
    store.providerFeedback[provider] = action === 'test' ? 'connected' : action === 'clear' ? 'cleared' :
      data.catalogError ? 'savedFallback' : data.storageKind === 'local-encrypted' ? 'savedLocal' : 'savedKey';
    if (!data.models) await store.refreshModelCatalog(false);
  } catch {
    // Backend errors may include request details. Only display local, fixed labels.
    store.providerFeedback[provider] = send ? 'providerError' : 'ipcRequired';
  } finally {
    store.providerBusy = null;
  }
}

interface CapabilityEntry {
  id: string;
  kind: string;
  name: string;
  description: string;
  availability: string;
  effects: string;
  revision: string;
}

interface SandboxCapabilities {
  platform: string;
  backend: string;
  networkIsolationSupported: boolean;
  filesystemIsolationSupported: boolean;
  resourceLimitsSupported: boolean;
  backends?: Array<{
    id: string;
    label: string;
    available: boolean;
    isolationLevel: string;
    notes: string;
  }>;
}

type BridgeCommand = (req: { id: string; type: string; [k: string]: unknown }) => Promise<{
  ok: boolean;
  data?: unknown;
  error?: string;
}>;

function dedupeChatMessages(messages: ChatItem[]): ChatItem[] {
  const out: ChatItem[] = [];
  const seenIds = new Set<string>();
  for (const msg of messages) {
    if (!msg) continue;
    if (seenIds.has(msg.id)) continue;
    const prev = out[out.length - 1];
    const isNearDuplicate =
      prev &&
      !prev.attachments?.length && !msg.attachments?.length &&
      !prev.uiWidgets?.some(w => isDecisionKind(w.kind)) && !msg.uiWidgets?.some(w => isDecisionKind(w.kind)) &&
      prev.role === msg.role &&
      prev.text.trim() === (msg.text ?? '').trim() &&
      Math.abs((msg.timestamp ?? 0) - (prev.timestamp ?? 0)) < 15_000;
    if (isNearDuplicate) {
      // Keep the richer message (prefer one with steps, uiWidgets, or artifactRefs)
      const prevScore =
        (prev.steps?.length ?? 0) + (prev.uiWidgets?.length ?? 0) + (prev.artifactRefs?.length ?? 0);
      const curScore =
        (msg.steps?.length ?? 0) + (msg.uiWidgets?.length ?? 0) + (msg.artifactRefs?.length ?? 0);
      if (curScore > prevScore || (!prev.id.startsWith('fd-') && msg.id.startsWith('fd-'))) {
        seenIds.add(msg.id);
        out[out.length - 1] = msg;
      }
      continue;
    }
    seenIds.add(msg.id);
    out.push(msg);
  }
  return out;
}

function getBridgeApi():
  | {
      sendCommand: BridgeCommand;
      selectFolder?: () => Promise<string | null>;
      selectFile?: () => Promise<string | null>;
      onRuntimeEvent?: (handler: (ev: unknown) => void) => void;
    }
  | undefined {
  return (
    window as unknown as {
      agentIdeaBridge?: {
        sendCommand: BridgeCommand;
        selectFolder?: () => Promise<string | null>;
        selectFile?: () => Promise<string | null>;
        onRuntimeEvent?: (handler: (ev: unknown) => void) => void;
      };
    }
  ).agentIdeaBridge;
}

export interface ProjectContext {
  references: Array<{ alias: string; path: string }>;
  review: {
    fingerprint: string;
    files: string[];
    changed: string[];
    findings: string[];
    timestamp: number;
    modelId?: string;
    advice?: string;
  };
}

export type ProjectContextCommand =
  | { type: 'PROJECT_CONTEXT_GET' }
  | { type: 'REFERENCE_PICK' | 'REFERENCE_REMOVE'; alias: string }
  | { type: 'GUIDANCE_REVIEW'; fingerprint: string };

const contextErrors = [
  'REFERENCE_CANCELLED', 'REFERENCE_DENIED', 'GUIDANCE_STALE', 'GUIDANCE_UNAVAILABLE',
  'GUIDANCE_BUDGET', 'GUIDANCE_BUSY', 'GUIDANCE_FAILED', 'PROJECT_CONTEXT_FAILED',
] as const;
type ContextError = typeof contextErrors[number];

export async function projectContextCommand(projectId: string, command: ProjectContextCommand)
  : Promise<{ ok: true; data: ProjectContext } | { ok: false; error: ContextError }> {
  try {
    const reply = await getBridgeApi()?.sendCommand({ id: crypto.randomUUID(), projectId, ...command });
    const data = reply?.data as ProjectContext | undefined;
    if (reply?.ok && data && Array.isArray(data.references) && typeof data.review?.fingerprint === 'string' &&
        Array.isArray(data.review.files) && Array.isArray(data.review.changed) && Array.isArray(data.review.findings)) {
      return { ok: true, data };
    }
    const error = contextErrors.find(code => code === reply?.error);
    if (error) return { ok: false, error };
  } catch {
    // Keep transport errors, local paths and provider internals out of notices.
  }
  return { ok: false, error: 'PROJECT_CONTEXT_FAILED' };
}

type ExplorerCommand =
  | { type: 'EXPLORER_GET_STATE' }
  | { type: 'EXPLORER_SET_COORDINATOR'; modelId: string | null }
  | { type: 'EXPLORER_CANCEL'; requestId: string }
  | { type: 'EXPLORER_RUN'; input: Pick<ExplorerSession, 'trigger' | 'focus' | 'modelId'> & {
      question: string; evidence: string; language: UiLocale;
    } };

export async function explorerCommand(projectId: string, command: ExplorerCommand, id = crypto.randomUUID())
  : Promise<{ data?: ExplorerState; error?: string }> {
  try {
    const reply = await getBridgeApi()?.sendCommand({ id, projectId, ...command });
    if (reply?.ok && typeof (reply.data as ExplorerState | undefined)?.running === 'boolean') {
      return { data: reply.data as ExplorerState };
    }
    const error = reply?.error ?? '';
    if (/^(EXPLORER_(BUSY|STALE|CANCELLED|TIMEOUT|BUDGET|UNAVAILABLE|FAILED|DUPLICATE|OUTPUT_LIMIT|PROVIDER_ERROR)|INVALID_EXPLORER_(INPUT|RESULT))$/.test(error)) {
      return { error };
    }
  } catch {
    // A transport error can contain provider details. Display only fixed local messages.
  }
  return { error: 'EXPLORER_FAILED' };
}

const emptyMemory: MemorySummaryState = {
  validityEpoch: 1, totalCount: 0, countsByKind: {}, countsByValidity: {},
  heads: {}, entries: [], recentSignals: [],
};
type MemoryCommand =
  | { type: 'MEMORY_ADD_GUIDANCE'; kind: 'norm' | 'preference'; content: string }
  | { type: 'MEMORY_REMOVE_GUIDANCE'; memoryId: string };

function createProjectState(
  projectId: string,
  name: string,
  folderPath: string,
  sourceKind: ProjectUiState['sourceKind'] = 'NEW',
): ProjectUiState {
  return {
    projectId,
    name,
    explorer: { trigger: '', focus: '', question: '', evidence: '', modelId: '', updates: 0 },
    folderPath,
    sourceKind,
    executionMode: 'RESTRICTED',
    settingsOverride: { roleModels: {} },
    stopped: false,
    safetyEpoch: 1,
    messages: [],
    decisionDrafts: {},
    checklists: [],
    milestones: [],
    sessions: [],
    deliverableVerifications: [],
    internalSnapshot: {
      asOfSeq: 0,
      pendingMutationsCount: 0,
      safetyEpoch: 1,
      ownershipEpochs: {},
    },
    composerDraft: '',
    mdiGroups: [
      {
        groupId: 'grp-main',
        tabs: [
          { id: 'tab-chat', kind: 'chat', title: 'Chat', closable: false },
          { id: 'tab-watch', kind: 'watch', title: 'Active Watch', closable: true },
          { id: 'tab-pipeline', kind: 'pipeline', title: 'Pipeline', closable: true },
          { id: 'tab-observer', kind: 'observer', title: 'Session Observer', closable: true },
        ],
        activeTabId: 'tab-chat',
      },
    ],
    activeGroupId: 'grp-main',
  };
}

export const useRuntimeStore = defineStore('runtime', {
  state: () => ({
    activeProjectId: null as string | null,
    projects: {} as Record<string, ProjectUiState>,
    providerMode: 'ScriptedTestProvider (Deterministic)' as string,
    apiKeyConfigured: false,
    providers: { openai: false, anthropic: false, xai: false },
    providerFeedback: { openai: '', anthropic: '', xai: '' } as Record<ApiProvider, string>,
    providerBusy: null as ApiProvider | null,
    storageKind: 'ephemeral' as 'safeStorage' | 'local-encrypted' | 'ephemeral',
    selectedModel: 'gpt-6.2-sol',
    appSessionCompactThresholdTokens: 64_000,
    appExecutionMode: 'RESTRICTED' as 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION',
    appSandboxBackend: 'auto' as string,
    appSandboxConfig: {
      backend: 'auto',
      allowNetwork: false,
      networkMode: 'none',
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
      qemuArch: 'x86_64',
      qemuAccel: 'auto',
    } as SandboxConfigState,
    appEmulatorConfig: {
      profiles: {
        x86_64: { defaultMachine: 'q35', defaultAccel: 'auto', defaultMemoryMb: 256 },
        aarch64: { defaultMachine: 'virt', defaultAccel: 'auto', defaultMemoryMb: 256 },
        riscv64: { defaultMachine: 'virt', defaultAccel: 'auto', defaultMemoryMb: 256 },
        arm: { defaultMachine: 'virt', defaultAccel: 'auto', defaultMemoryMb: 256 },
      },
      images: [],
    } as EmulatorConfigState,
    emulatorCapabilities: null as EmulatorCapabilitiesState | null,
    projectDocuments: [] as Array<{ path: string; category: 'checklist' | 'handoff' | 'report' | 'artifact' }>,
    selectedDocPath: '' as string,
    selectedDocContent: '' as string,
    deliverableDiscovery: null as DeliverableDiscoveryResult | null,
    verificationTarget: null as { projectId: string; path: string } | null,
    previewEntryPath: '' as string,
    previewHtml: '' as string,
    previewAsset: null as DeliverableAssetPreview | null,
    previewConsoleLogs: [] as Array<{ level: 'warn' | 'error'; message: string; timestamp: number }>,
    verifyingDeliverable: false,
    pipelineRunning: false,
    lastPushSeq: 0,
    projectContextSeq: 0,
    lastLiveUpdateAt: 0,
    livePushConnected: false,
    lastPushReason: '',
    _pushListenerAttached: false,
    _lastDocRefreshAt: 0,
    modelCatalog: [
      {
        id: 'gpt-6.3-astra',
        ownedBy: 'openai',
        tierHint: 'reasoning',
        modalities: ['text', 'image', 'file'],
        contextWindowTokens: 1_050_000,
        maxOutputTokens: 128_000,
        costTier: 'high',
        latencyTier: 'slow',
        recommendedFor: ['coordinator', 'reviewer'],
        strengths: ['Top-tier multi-step reasoning, DAG decomposition, and architecture planning', 'Highest code review accuracy and subtle defect detection'],
        tradeoffs: ['Highest token cost per turn', 'Slower latency than Sol or Luna'],
        source: 'deterministic-fallback',
      },
      {
        id: 'gpt-6.2-sol',
        ownedBy: 'openai',
        tierHint: 'balanced',
        modalities: ['text', 'image', 'file'],
        contextWindowTokens: 1_050_000,
        maxOutputTokens: 128_000,
        costTier: 'medium',
        latencyTier: 'moderate',
        recommendedFor: ['executor', 'coordinator'],
        strengths: ['Strong coding, refactoring, and multi-round tool execution balance', '1.05M context window with reliable structured outputs'],
        tradeoffs: ['Slightly less deep on adversarial edge-case reasoning than Astra'],
        source: 'deterministic-fallback',
      },
      {
        id: 'gpt-6.1-terra',
        ownedBy: 'openai',
        tierHint: 'balanced',
        modalities: ['text', 'image', 'file'],
        contextWindowTokens: 1_050_000,
        maxOutputTokens: 128_000,
        costTier: 'medium',
        latencyTier: 'fast',
        recommendedFor: ['executor', 'conversation'],
        strengths: ['Optimized for visual/UI reasoning, multimodal layout inspection, and fast drafting'],
        tradeoffs: ['Less specialized for heavy backend/systems architecture than Astra/Sol'],
        source: 'deterministic-fallback',
      },
      {
        id: 'gpt-6-luna',
        ownedBy: 'openai',
        tierHint: 'fast',
        modalities: ['text', 'image', 'file'],
        contextWindowTokens: 1_050_000,
        maxOutputTokens: 128_000,
        costTier: 'low',
        latencyTier: 'fast',
        recommendedFor: ['conversation', 'reporter'],
        strengths: ['Lowest cost and fastest response latency in the GPT-6 family', 'Ideal for intake, routing, compaction summaries, and report synthesis'],
        tradeoffs: ['Lower complex multi-file coding and deep review accuracy than Sol/Astra'],
        source: 'deterministic-fallback',
      },
    ] as CatalogModelEntry[],
    catalogFromLiveApi: false,
    roleModels: {
      conversation: 'gpt-6-luna',
      coordinator: 'gpt-6.3-astra',
      executor: 'gpt-6.2-sol',
      reviewer: 'gpt-6.3-astra',
      reporter: 'gpt-6-luna',
    } as Record<string, string>,
    appEnabledFeatures: {} as Record<string, boolean>,
    appEnabledSkills: {} as Record<string, boolean>,
    appEnabledMethodologies: {} as Record<string, boolean>,
    builtinFeatures: [] as BuiltinFeatureEntry[],
    skillsCatalog: [] as SkillCatalogEntry[],
    methodologiesCatalog: [] as MethodologyCatalogEntry[],
    catalogFallback: false,
    projectError: '' as string,
    selectedObserverSessionId: null as string | null,
    inspectorOpen: true,
    workspaceViewMode: 'deep' as WorkspaceViewMode,
    advancedDeckTab: 'watch' as AdvancedDeckTab,
    activeDetailTarget: null as ActiveDetailTarget | null,
    simpleDetailOpen: false,
    darkMode: false,
    locale: 'en' as UiLocale,
    appReportLanguage: 'auto' as ReportLanguageSetting,
    appThinkInEnglish: true,
    openProjectDialogVisible: false,
    trustedHostConfirmVisible: false,
    globalSettingsVisible: false,
    projectSettingsVisible: false,
    capabilitiesList: [] as CapabilityEntry[],
    sandboxCapabilities: null as SandboxCapabilities | null,
    replyToReportId: null as string | null,
    sendingChat: false,
    respondingToDecision: null as string | null,
    syncNotice: '' as string,
    inspectorSession: {
      messages: [] as InspectorChatMessage[],
      escalations: [] as InspectorEscalationRecord[],
      meta: { totalInputTokens: 0, totalCachedTokens: 0, cacheHitRatePct: 0, turns: 0 } as InspectorSessionMeta,
      health: null as InspectorHealthSnapshot | null,
      sending: false,
      forwarding: false,
      draft: '',
      focusContext: '',
    },
  }),

  getters: {
    memorySummary(state): MemorySummaryState {
      return (state.activeProjectId && state.projects[state.activeProjectId]?.memorySummary) || emptyMemory;
    },
    projectList(state): ProjectUiState[] {
      return Object.values(state.projects);
    },
    currentProject(state): ProjectUiState | null {
      if (!state.activeProjectId) return null;
      return state.projects[state.activeProjectId] ?? null;
    },
    selectedObserverSession(state): SessionTimelineEntry | null {
      const proj = state.activeProjectId ? state.projects[state.activeProjectId] : null;
      if (!proj || !state.selectedObserverSessionId) return null;
      return proj.sessions.find((s) => s.sessionId === state.selectedObserverSessionId) ?? null;
    },
    effectiveReportLanguage(state): 'en' | 'ko' | 'ja' | 'zh' {
      const proj = state.activeProjectId ? state.projects[state.activeProjectId] : null;
      const setting = proj?.settingsOverride.reportLanguage ?? state.appReportLanguage;
      return setting === 'auto' ? state.locale : setting;
    },
    effectiveThinkInEnglish(state): boolean {
      const proj = state.activeProjectId ? state.projects[state.activeProjectId] : null;
      return proj?.settingsOverride.thinkInEnglish ?? state.appThinkInEnglish;
    },
  },

  actions: {
    async pickFolder(): Promise<string | null> {
      const api = getBridgeApi();
      if (!api?.selectFolder) return null;
      return api.selectFolder();
    },

    async pickFile(): Promise<string | null> {
      const api = getBridgeApi();
      if (!api?.selectFile) return null;
      return api.selectFile();
    },

    async hydrateFromBackend() {
      const bridge = getBridgeApi();
      const send = bridge?.sendCommand;
      if (!send) return;

      if (!this._pushListenerAttached && bridge?.onRuntimeEvent) {
        bridge.onRuntimeEvent((ev) => this.handleRuntimePushEvent(ev));
        this._pushListenerAttached = true;
        this.livePushConnected = true;
      }

      const appRes = await send({ id: `app-${Date.now()}`, type: 'GET_APP_SETTINGS' });
      if (appRes.ok && appRes.data) {
        const a = appRes.data as {
          defaultModel?: string;
          sessionCompactThresholdTokens?: number;
          executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
          sandboxBackend?: string;
          sandboxConfig?: Partial<SandboxConfigState>;
          sandboxCapabilities?: SandboxCapabilities | null;
          emulatorConfig?: EmulatorConfigState;
          emulatorCapabilities?: EmulatorCapabilitiesState;
          darkMode?: boolean;
          locale?: UiLocale;
          workspaceViewMode?: WorkspaceViewMode;
          reportLanguage?: ReportLanguageSetting;
          thinkInEnglish?: boolean;
          inspectorOpen?: boolean;
          activeProjectId?: string | null;
          roleModels?: Record<string, string>;
          enabledFeatures?: Record<string, boolean>;
          enabledSkills?: Record<string, boolean>;
          enabledMethodologies?: Record<string, boolean>;
          builtinFeatures?: BuiltinFeatureEntry[];
          skills?: SkillCatalogEntry[];
          methodologies?: MethodologyCatalogEntry[];
        };
        if (a.defaultModel) this.selectedModel = a.defaultModel;
        if (typeof a.sessionCompactThresholdTokens === 'number') {
          this.appSessionCompactThresholdTokens = a.sessionCompactThresholdTokens;
        }
        if (a.executionMode) this.appExecutionMode = a.executionMode;
        if (a.sandboxBackend) this.appSandboxBackend = a.sandboxBackend;
        if (a.sandboxConfig) this.appSandboxConfig = { ...this.appSandboxConfig, ...a.sandboxConfig };
        if (a.sandboxCapabilities) this.sandboxCapabilities = a.sandboxCapabilities;
        if (a.emulatorConfig) {
          this.appEmulatorConfig = {
            profiles: { ...this.appEmulatorConfig.profiles, ...(a.emulatorConfig.profiles ?? {}) },
            images: a.emulatorConfig.images ?? [],
          };
        }
        if (a.emulatorCapabilities) this.emulatorCapabilities = a.emulatorCapabilities;
        if (typeof a.darkMode === 'boolean') this.darkMode = a.darkMode;
        if (a.locale === 'en' || a.locale === 'ko') {
          this.locale = a.locale;
        } else {
          this.locale = 'en';
        }
        if (
          a.workspaceViewMode === 'simple' ||
          a.workspaceViewMode === 'advanced' ||
          a.workspaceViewMode === 'deep'
        ) {
          this.workspaceViewMode = a.workspaceViewMode;
        }
        if (a.reportLanguage) this.appReportLanguage = a.reportLanguage;
        if (typeof a.thinkInEnglish === 'boolean') this.appThinkInEnglish = a.thinkInEnglish;
        if (typeof document !== 'undefined') {
          document.documentElement.lang = this.locale;
        }
        if (typeof a.inspectorOpen === 'boolean') this.inspectorOpen = a.inspectorOpen;
        if (a.activeProjectId) this.activeProjectId = a.activeProjectId;
        if (a.enabledFeatures) this.appEnabledFeatures = { ...a.enabledFeatures };
        if (a.enabledSkills) this.appEnabledSkills = { ...a.enabledSkills };
        if (a.enabledMethodologies) this.appEnabledMethodologies = { ...a.enabledMethodologies };
        if (a.builtinFeatures) this.builtinFeatures = a.builtinFeatures;
        if (a.skills) this.skillsCatalog = a.skills;
        if (a.methodologies) this.methodologiesCatalog = a.methodologies;
        if (a.roleModels) {
          for (const role of Object.keys(this.roleModels)) {
            this.roleModels[role] = a.roleModels[role] ?? '';
          }
        }
      }

      const statusRes = await send({ id: `st-${Date.now()}`, type: 'GET_PROVIDER_STATUS' });
      if (statusRes.ok && statusRes.data) {
        this.applyProviderStatus(statusRes.data as ProviderStatus);
      }

      await this.refreshModelCatalog(false);
      await this.refreshCapabilities();

      const listRes = await send({ id: `ls-${Date.now()}`, type: 'PROJECT_LIST' });
      if (listRes.ok && Array.isArray(listRes.data)) {
        for (const p of listRes.data as Array<{
          projectId: string;
          name: string;
          executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
          settingsOverride?: ProjectSettingsOverride;
          source?: { kind?: ProjectUiState['sourceKind']; canonicalIdentity?: string };
        }>) {
          if (!this.projects[p.projectId]) {
            const uiProj = createProjectState(
              p.projectId,
              p.name,
              p.source?.canonicalIdentity ?? '',
              p.source?.kind ?? 'NEW',
            );
            if (p.settingsOverride) {
              uiProj.settingsOverride = {
                defaultModel: p.settingsOverride.defaultModel,
                executionMode: p.settingsOverride.executionMode,
                sandboxBackend: p.settingsOverride.sandboxBackend,
                sandboxConfig: p.settingsOverride.sandboxConfig
                  ? { ...p.settingsOverride.sandboxConfig }
                  : undefined,
                roleModels: { ...(p.settingsOverride.roleModels ?? {}) },
                enabledFeatures: p.settingsOverride.enabledFeatures
                  ? { ...p.settingsOverride.enabledFeatures }
                  : undefined,
                enabledSkills: p.settingsOverride.enabledSkills
                  ? { ...p.settingsOverride.enabledSkills }
                  : undefined,
                enabledMethodologies: p.settingsOverride.enabledMethodologies
                  ? { ...p.settingsOverride.enabledMethodologies }
                  : undefined,
              };
            }
            uiProj.executionMode = uiProj.settingsOverride.executionMode ?? this.appExecutionMode;
            this.projects[p.projectId] = uiProj;
          }
          if (!this.activeProjectId) {
            this.activeProjectId = p.projectId;
          }
        }
      }

      if (this.activeProjectId) {
        await this.selectProject(this.activeProjectId);
      }
    },

    async openProjectFolder(name: string, targetDir: string) {
      const cleanFolder = targetDir.trim();
      if (!cleanFolder) {
        this.projectError = translate(this.locale, 'errors.folderRequired');
        return;
      }
      this.projectError = '';
      const cleanName = name.trim() || cleanFolder.split(/[/\\]/).pop() || 'Untitled Project';
      const projectId = `proj-${Date.now()}`;
      const send = getBridgeApi()?.sendCommand;

      let sourceKind: ProjectUiState['sourceKind'] = 'NEW';
      let deskSummary = `Initialized project at ${cleanFolder}.`;
      let initialSessions: SessionTimelineEntry[] = [];

      if (send) {
        const res = await send({
          id: `open-${Date.now()}`,
          type: 'PROJECT_OPEN_FOLDER',
          projectId,
          name: cleanName,
          targetDir: cleanFolder,
        });
        if (!res.ok) {
          this.projectError = res.error ?? 'Failed to open project folder';
          return;
        }
        const d = res.data as {
          project?: { source?: { kind?: ProjectUiState['sourceKind'] } };
          deskSummary?: string;
          sessions?: SessionTimelineEntry[];
        };
        sourceKind = d.project?.source?.kind ?? 'NEW';
        if (d.deskSummary) deskSummary = d.deskSummary;
        if (d.sessions) initialSessions = d.sessions;
      }

      const proj = createProjectState(projectId, cleanName, cleanFolder, sourceKind);
      proj.sessions = initialSessions;
      proj.messages.push({
        id: `desk-init-${Date.now()}`,
        role: 'assistant',
        text: deskSummary,
        timestamp: Date.now(),
      });
      this.projects[projectId] = proj;
      this.activeProjectId = projectId;
      this.selectedObserverSessionId = initialSessions[0]?.sessionId ?? null;
      void this.refreshProjectDocuments(projectId);
    },

    async selectProject(projectId: string) {
      if (!this.projects[projectId]) return;
      this.activeProjectId = projectId;
      this.selectedObserverSessionId = null;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        const reopenRes = await send({
          id: `reopen-${Date.now()}`,
          type: 'PROJECT_REOPEN',
          projectId,
        });
        if (reopenRes.ok && reopenRes.data) {
          const d = reopenRes.data as {
            sessions?: SessionTimelineEntry[];
            messages?: ChatItem[];
            uiLayout?: { mdiGroups?: MdiTabGroup[]; activeGroupId?: string; composerDraft?: string };
            effectiveSettings?: {
              projectOverrides?: ProjectSettingsOverride;
              effective?: { executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION' };
            };
          };
          const proj = this.projects[projectId]!;
          if (d.sessions) proj.sessions = d.sessions;
          if (d.messages && d.messages.length > 0) proj.messages = dedupeChatMessages(d.messages);
          if (d.uiLayout?.mdiGroups && d.uiLayout.mdiGroups.length > 0) {
            proj.mdiGroups = d.uiLayout.mdiGroups;
          }
          if (d.uiLayout?.activeGroupId) {
            proj.activeGroupId = d.uiLayout.activeGroupId;
          }
          if (typeof d.uiLayout?.composerDraft === 'string') {
            proj.composerDraft = d.uiLayout.composerDraft;
          }
          if (d.effectiveSettings?.projectOverrides) {
            proj.settingsOverride = {
              defaultModel: d.effectiveSettings.projectOverrides.defaultModel,
              sessionCompactThresholdTokens:
                d.effectiveSettings.projectOverrides.sessionCompactThresholdTokens,
              executionMode: d.effectiveSettings.projectOverrides.executionMode,
              sandboxBackend: d.effectiveSettings.projectOverrides.sandboxBackend,
              sandboxConfig: d.effectiveSettings.projectOverrides.sandboxConfig
                ? { ...d.effectiveSettings.projectOverrides.sandboxConfig }
                : undefined,
              roleModels: { ...(d.effectiveSettings.projectOverrides.roleModels ?? {}) },
              enabledFeatures: d.effectiveSettings.projectOverrides.enabledFeatures
                ? { ...d.effectiveSettings.projectOverrides.enabledFeatures }
                : undefined,
              enabledSkills: d.effectiveSettings.projectOverrides.enabledSkills
                ? { ...d.effectiveSettings.projectOverrides.enabledSkills }
                : undefined,
              enabledMethodologies: d.effectiveSettings.projectOverrides.enabledMethodologies
                ? { ...d.effectiveSettings.projectOverrides.enabledMethodologies }
                : undefined,
            };
          }
          if (d.effectiveSettings?.effective?.executionMode) {
            proj.executionMode = d.effectiveSettings.effective.executionMode;
          }
          // Restoring an Explorer tab can race the initial project runtime load.
          proj.explorer.updates++;
        }
      }
      await this.refreshProjectInspector(projectId);
      await this.refreshProjectDocuments(projectId);
      await this.refreshSkills();
      await this.refreshMethodologies();
    },

    applyProjectSnapshot(projectId: string, d: Record<string, unknown>) {
      const proj = this.projects[projectId];
      if (!proj) return;
      const snap = d as {
        asOfSeq?: number;
        pendingMutationsCount?: number;
        safetyEpoch?: number;
        stopped?: boolean;
        executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
        ownershipEpochs?: Record<string, number>;
        budgetUsedTokens?: number;
        persistenceMetrics?: RuntimeInternalSnapshot['persistenceMetrics'];
        checklistsFull?: ChecklistInspectItem[];
        activeChecklists?: ChecklistInspectItem[];
        milestones?: MilestoneInspectItem[];
        sessions?: SessionTimelineEntry[];
        messages?: ChatItem[];
        deliverableVerifications?: DeliverableVerificationResult[];
        pipelineRunning?: boolean;
        memorySummary?: MemorySummaryState;
      };
      proj.checklists = snap.checklistsFull ?? snap.activeChecklists ?? proj.checklists;
      if (snap.milestones) proj.milestones = snap.milestones;
      if (snap.sessions) proj.sessions = snap.sessions;
      if (Array.isArray(snap.deliverableVerifications)) {
        // Preserve in-memory screenshotDataUrl for matching verification ids when backend pushes summary updates
        const existingMap = new Map(
          proj.deliverableVerifications.map((v) => [v.id, v.screenshotDataUrl]),
        );
        proj.deliverableVerifications = snap.deliverableVerifications.map((v) => ({
          ...v,
          screenshotDataUrl: v.screenshotDataUrl ?? existingMap.get(v.id),
        }));
      }
      if (Array.isArray(snap.messages)) {
        const nextMessages = [...snap.messages];
        if (this.sendingChat) {
          const inflight = proj.messages.filter(
            (m) =>
              m.id.startsWith('optimistic-u-') &&
              !nextMessages.some(
                (sm) =>
                  sm.role === 'user' &&
                  sm.text.trim() === m.text.trim() &&
                  Math.abs((sm.timestamp ?? 0) - (m.timestamp ?? 0)) < 15_000,
              ),
          );
          nextMessages.push(...inflight);
        }
        proj.messages = dedupeChatMessages(nextMessages);
      }
      if (snap.executionMode) proj.executionMode = snap.executionMode;
      if (typeof snap.stopped === 'boolean') proj.stopped = snap.stopped;
      if (typeof snap.safetyEpoch === 'number') proj.safetyEpoch = snap.safetyEpoch;
      if (projectId === this.activeProjectId) this.pipelineRunning = Boolean(snap.pipelineRunning);
      if (snap.memorySummary) proj.memorySummary = snap.memorySummary;
      proj.internalSnapshot = {
        asOfSeq: snap.asOfSeq ?? 0,
        pendingMutationsCount: snap.pendingMutationsCount ?? 0,
        safetyEpoch: snap.safetyEpoch ?? proj.safetyEpoch,
        ownershipEpochs: snap.ownershipEpochs ?? {},
        budgetUsedTokens: snap.budgetUsedTokens,
        persistenceMetrics: snap.persistenceMetrics,
      };
      this.lastLiveUpdateAt = Date.now();
    },

    handleRuntimePushEvent(raw: unknown) {
      const ev = raw as {
        kind?: string;
        seq?: number;
        projectId?: string;
        reason?: string;
        snapshot?: Record<string, unknown>;
      } | null;
      if (!ev || ev.kind !== 'RUNTIME_EVENT' || typeof ev.seq !== 'number' || !ev.projectId ||
          (!ev.snapshot && ev.reason !== 'PROJECT_CONTEXT_UPDATED')) {
        return;
      }
      if (ev.seq <= this.lastPushSeq) return;
      this.lastPushSeq = ev.seq;
      this.lastPushReason = String(ev.reason ?? '');
      if (ev.reason === 'PROJECT_CONTEXT_UPDATED' && ev.projectId === this.activeProjectId) {
        this.projectContextSeq = ev.seq;
        // A changed shared or Explorer instruction can invalidate a pending suggestion.
        const project = this.projects[ev.projectId];
        if (project) project.explorer.updates++;
      }
      if (!ev.snapshot) return;
      if (ev.reason === 'TOOL_ARGUMENT_ACTIVITY') {
        // A sampled observation carries no project snapshot or document changes.
        const { sessionId, toolInputAt } = ev.snapshot;
        const project = this.projects[ev.projectId];
        if (!project) return;
        const session = project.sessions.find(s => s.sessionId === sessionId);
        if (!session || session.archived) return;
        if (toolInputAt === null) delete session.toolInputAt;
        else if (!project.stopped && typeof toolInputAt === 'number' && Number.isFinite(toolInputAt)) {
          session.toolInputAt = toolInputAt;
        }
        return;
      }
      this.applyProjectSnapshot(ev.projectId, ev.snapshot);
      if (ev.reason === 'EXPLORER_UPDATED' && this.projects[ev.projectId]) {
        this.projects[ev.projectId]!.explorer.updates++;
      }
      if (ev.projectId === this.activeProjectId && Date.now() - this._lastDocRefreshAt > 2000) {
        this._lastDocRefreshAt = Date.now();
        void this.refreshProjectDocuments(ev.projectId);
      }
    },

    async changeMemoryGuidance(projectId: string, command: MemoryCommand): Promise<string | null> {
      const project = this.currentProject;
      const send = getBridgeApi()?.sendCommand;
      if (!project || project.projectId !== projectId || !send || project.memoryGuidancePending) return 'memory.saveFailed';
      project.memoryGuidancePending = true;
      const previous = project.memorySummary;
      try {
        const reply = await send({ id: crypto.randomUUID(), projectId, ...command });
        const data = reply.data as MemorySummaryState | undefined;
        if (!reply.ok || !data || !Array.isArray(data.entries) || !Array.isArray(data.recentSignals) ||
            !data.heads || (data.guidanceEntries !== undefined && !Array.isArray(data.guidanceEntries))) {
          switch (reply.error) {
            case 'MEMORY_GUIDANCE_INVALID': return 'memory.invalid';
            case 'MEMORY_GUIDANCE_NOT_FOUND': return 'memory.notFound';
            case 'PROJECT_STOPPED_RESUME_REQUIRED': return 'memory.stopped';
            default: return 'memory.saveFailed';
          }
        }
        // A newer snapshot can arrive before the command reply. Never replace
        // another project's summary or roll a newer removal back.
        if (project.memorySummary === previous || (project.memorySummary?.validityEpoch ?? 0) < data.validityEpoch) {
          project.memorySummary = data;
        }
        return null;
      } catch {
        return 'memory.saveFailed';
      } finally {
        project.memoryGuidancePending = false;
      }
    },

    async refreshProjectInspector(projectId?: string | null) {
      if (projectId === undefined) projectId = this.activeProjectId;
      if (!projectId || !this.projects[projectId]) return;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const previous = this.projects[projectId]?.memorySummary;
      const snapRes = await send({
        id: `snap-${Date.now()}`,
        type: 'STATUS_SNAPSHOT',
        projectId,
      });
      if (snapRes.ok && snapRes.data) {
        const data = snapRes.data as Record<string, unknown>;
        this.applyProjectSnapshot(projectId, previous === this.projects[projectId]?.memorySummary
          ? data : { ...data, memorySummary: undefined });
        if ((snapRes.data as { pipelineRunning?: boolean }).pipelineRunning) {
          this.schedulePipelinePoll(projectId);
        }
      }
    },

    async refreshCapabilities() {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `cap-${Date.now()}`,
        type: 'GET_CAPABILITIES',
        projectId: this.activeProjectId ?? undefined,
      });
      if (res.ok && res.data) {
        const d = res.data as {
          capabilities?: CapabilityEntry[];
          sandboxCapabilities?: SandboxCapabilities | null;
        };
        if (d.capabilities) this.capabilitiesList = d.capabilities;
        if (d.sandboxCapabilities) this.sandboxCapabilities = d.sandboxCapabilities;
      }
    },

    async respondToDecision(widgetId: string, response: DecisionResponse) {
      const project = this.currentProject;
      const send = getBridgeApi()?.sendCommand;
      if (!project || project.stopped || this.sendingChat || this.respondingToDecision || !send) return false;
      const pending = project.messages.some(message => message.role === 'assistant' &&
        message.uiWidgets?.some(w => w.id === widgetId && isDecisionKind(w.kind) && !w.stale && !w.response));
      if (!pending) return false;
      this.respondingToDecision = widgetId;
      try {
        const result = await send({
          id: crypto.randomUUID(), type: 'CHAT_RESPOND', projectId: project.projectId, widgetId, response,
        });
        const data = result.data as { messages?: ChatItem[]; pipelineRunning?: boolean } | undefined;
        if (!result.ok || !Array.isArray(data?.messages)) {
          await this.refreshProjectInspector(project.projectId);
          return false;
        }
        project.messages = dedupeChatMessages(data.messages);
        delete project.decisionDrafts[widgetId];
        if (data.pipelineRunning) this.schedulePipelinePoll(project.projectId);
        await this.refreshProjectInspector(project.projectId);
        return true;
      } catch {
        return false;
      } finally {
        this.respondingToDecision = null;
      }
    },

    async sendPrompt(text: string, attachments: ChatAttachment[] = []) {
      const proj = this.currentProject;
      if (!proj || this.sendingChat || this.respondingToDecision || proj.stopped || (!text.trim() && attachments.length === 0)) return false;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return false;
      const replyRef = this.replyToReportId ?? undefined;
      const optimisticId = `optimistic-u-${Date.now()}`;
      proj.messages.push({
        id: optimisticId,
        role: 'user',
        text: replyRef ? `[Reply to ${replyRef}] ${text}` : text,
        attachments: attachments.length > 0 ? attachments.map(({ name, mimeType, sizeBytes }) => ({ name, mimeType, sizeBytes })) : undefined,
        timestamp: Date.now(),
      });
      proj.composerDraft = '';
      this.replyToReportId = null;

      this.sendingChat = true;
      let accepted = false;
      try {
        const res = await send({
          id: `chat-${Date.now()}`,
          type: 'CHAT_SEND',
          projectId: proj.projectId,
          text,
          replyToReportId: replyRef,
          attachments: attachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            dataUrl: a.dataUrl,
          })),
        });
        if (res.ok && res.data) {
          accepted = true;
          const d = res.data as {
            assistantMessageId?: string;
            replyText?: string;
            steps?: ChatStepSummary[];
            uiWidgets?: InteractiveUiWidget[];
            messages?: ChatItem[];
            sessions?: SessionTimelineEntry[];
          };
          if (d.sessions) proj.sessions = d.sessions;
          if (Array.isArray(d.messages) && d.messages.length > 0) {
            proj.messages = dedupeChatMessages(d.messages);
          } else if (d.replyText) {
            const exists =
              (d.assistantMessageId && proj.messages.some((m) => m.id === d.assistantMessageId)) ||
              proj.messages.some(
                (m) =>
                  m.role === 'assistant' &&
                  m.text.trim() === d.replyText!.trim() &&
                  Math.abs(Date.now() - (m.timestamp ?? 0)) < 15_000,
              );
            if (!exists) {
              proj.messages.push({
                id: d.assistantMessageId ?? `fd-${Date.now()}`,
                role: 'assistant',
                text: d.replyText,
                steps: d.steps,
                uiWidgets: d.uiWidgets,
                timestamp: Date.now(),
              });
            }
            proj.messages = dedupeChatMessages(proj.messages);
          }
          await this.refreshProjectInspector(proj.projectId);
          if ((res.data as { pipelineRunning?: boolean }).pipelineRunning) {
            this.schedulePipelinePoll(proj.projectId);
          }
          return true;
        }
        throw new Error(res.error || 'CHAT_SEND_FAILED');
      } catch (error) {
        proj.messages.push({
          id: `err-${Date.now()}`, role: 'assistant', timestamp: Date.now(),
          text: 'Error: ' + (error instanceof Error ? error.message : 'CHAT_SEND_FAILED'),
        });
        return accepted;
      } finally {
        if (!accepted) {
          proj.messages = proj.messages.filter(m => m.id !== optimisticId);
          proj.composerDraft ||= text;
          if (this.currentProject?.projectId === proj.projectId) this.replyToReportId ??= replyRef ?? null;
        }
        this.sendingChat = false;
      }
    },

    async triggerResume() {
      const proj = this.currentProject;
      if (!proj) return;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        const res = await send({
          id: `res-${Date.now()}`,
          type: 'CONTROL_RESUME',
          projectId: proj.projectId,
        });
        if (res.ok) {
          proj.stopped = false;
          await this.refreshProjectInspector(proj.projectId);
          if ((res.data as { pipelineRunning?: boolean }).pipelineRunning) {
            this.schedulePipelinePoll(proj.projectId);
          }
        }
      } else {
        proj.stopped = false;
      }
    },

    async syncWorkspaceToSource() {
      const proj = this.currentProject;
      if (!proj) return;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `sync-${Date.now()}`,
        type: 'WORKSPACE_SYNC_TO_SOURCE',
        projectId: proj.projectId,
      });
      if (res.ok && res.data) {
        const d = res.data as { count?: number; alreadyInPlace?: boolean };
        this.syncNotice = d.alreadyInPlace ? '0' : String(d.count ?? 0);
        setTimeout(() => {
          this.syncNotice = '';
        }, 4000);
      }
    },

    async refreshInspectorSession(projectId?: string | null) {
      if (projectId === undefined) projectId = this.activeProjectId;
      if (!projectId) return;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({ id: `iget-${Date.now()}`, type: 'INSPECTOR_GET_STATE', projectId });
      if (res.ok && res.data && projectId === this.activeProjectId) {
        const d = res.data as {
          messages?: InspectorChatMessage[];
          escalations?: InspectorEscalationRecord[];
          meta?: InspectorSessionMeta;
          health?: InspectorHealthSnapshot;
        };
        this.inspectorSession.messages = d.messages ?? [];
        this.inspectorSession.escalations = d.escalations ?? [];
        if (d.meta) this.inspectorSession.meta = d.meta;
        if (d.health) this.inspectorSession.health = d.health;
      }
    },

    async sendInspectorChat(text: string, modelId?: string) {
      const proj = this.currentProject;
      const clean = text.trim();
      if (!proj || !clean || this.inspectorSession.sending) return;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      this.inspectorSession.sending = true;
      this.inspectorSession.draft = '';
      try {
        const res = await send({
          id: `ichat-${Date.now()}`,
          type: 'INSPECTOR_CHAT_SEND',
          projectId: proj.projectId,
          text: clean,
          modelId: modelId ?? (proj.inspectorModelId || undefined),
          focusContext: this.inspectorSession.focusContext || undefined,
        });
        if (res.ok && res.data) {
          const d = res.data as {
            messages?: InspectorChatMessage[];
            meta?: InspectorSessionMeta;
            health?: InspectorHealthSnapshot;
          };
          this.inspectorSession.messages = d.messages ?? [];
          if (d.meta) this.inspectorSession.meta = d.meta;
          if (d.health) this.inspectorSession.health = d.health;
          this.inspectorSession.focusContext = '';
        }
      } finally {
        this.inspectorSession.sending = false;
      }
    },

    async clearInspectorChat() {
      const proj = this.currentProject;
      if (!proj) return;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      await send({ id: `iclr-${Date.now()}`, type: 'INSPECTOR_CLEAR_CHAT', projectId: proj.projectId });
      this.inspectorSession.messages = [];
    },

    async forwardInspectorToCoordinator(payload: {
      title: string;
      summary: string;
      suggestedActions: string[];
      relatedIds?: string[];
      wakeCoordinator?: boolean;
    }): Promise<InspectorEscalationRecord | null> {
      const proj = this.currentProject;
      if (!proj) return null;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return null;
      this.inspectorSession.forwarding = true;
      try {
        const res = await send({
          id: `ifwd-${Date.now()}`,
          type: 'INSPECTOR_FORWARD_TO_COORDINATOR',
          projectId: proj.projectId,
          title: payload.title,
          summary: payload.summary,
          suggestedActions: payload.suggestedActions,
          relatedIds: payload.relatedIds,
          wakeCoordinator: Boolean(payload.wakeCoordinator),
        });
        if (res.ok && res.data) {
          const d = res.data as {
            escalation?: InspectorEscalationRecord;
            escalations?: InspectorEscalationRecord[];
            health?: InspectorHealthSnapshot;
          };
          if (d.escalations) this.inspectorSession.escalations = d.escalations;
          if (d.health) this.inspectorSession.health = d.health;
          return d.escalation ?? null;
        }
        return null;
      } finally {
        this.inspectorSession.forwarding = false;
      }
    },

    openInspectorWithPrompt(prompt: string, focusContext?: string) {
      this.inspectorSession.focusContext = focusContext ?? '';
      this.inspectorSession.draft = prompt;
      this.openMdiTab('inspector', 'Inspector Chat');
      void this.refreshInspectorSession();
    },

    discussInMainChat(refLabel: string) {
      const proj = this.currentProject;
      if (!proj) return;
      proj.composerDraft = `[Ref: ${refLabel}] ${proj.composerDraft}`;
      this.openMdiTab('chat', 'Chat');
    },

    schedulePipelinePoll(projectId: string) {
      const key = `__poll_${projectId}`;
      const win = window as unknown as Record<string, ReturnType<typeof setTimeout> | undefined>;
      if (win[key]) return;
      win[key] = setTimeout(() => {
        win[key] = undefined;
        if (this.activeProjectId === projectId || this.projects[projectId]) {
          void this.refreshProjectInspector(projectId);
        }
      }, 2500);
    },

    async refreshProjectDocuments(projectId?: string | null) {
      if (projectId === undefined) projectId = this.activeProjectId;
      if (!projectId) return;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({ id: `docs-${Date.now()}`, type: 'PROJECT_DOCUMENTS_LIST', projectId });
      if (res.ok && res.data) {
        const d = res.data as { files?: Array<{ path: string; category: 'checklist' | 'handoff' | 'report' | 'artifact' }> };
        this.projectDocuments = d.files ?? [];
      }
    },

    async openDocumentInPipeline(path: string) {
      const proj = this.currentProject;
      if (!proj || !path) return;
      this.openMdiTab('pipeline', 'Pipeline');
      await this.refreshProjectDocuments(proj.projectId);
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      this.selectedDocPath = path;
      const res = await send({
        id: `docread-${Date.now()}`,
        type: 'PROJECT_DOCUMENT_READ',
        projectId: proj.projectId,
        path,
      });
      if (res.ok && res.data) {
        this.selectedDocContent = (res.data as { content?: string }).content ?? '';
      } else {
        this.selectedDocContent = `Failed to read ${path}: ${res.error ?? 'Unknown error'}`;
      }
    },

    persistProjectLayout() {
      const proj = this.currentProject;
      const send = getBridgeApi()?.sendCommand;
      if (!proj || !send) return;
      void send({
        id: `lay-${Date.now()}`,
        type: 'SET_PROJECT_UI_LAYOUT',
        projectId: proj.projectId,
        layout: JSON.parse(
          JSON.stringify({
            mdiGroups: proj.mdiGroups,
            activeGroupId: proj.activeGroupId,
            composerDraft: proj.composerDraft,
          }),
        ),
      });
    },

    async setInspectorOpen(open: boolean) {
      this.inspectorOpen = open;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `app-insp-${Date.now()}`, type: 'SET_APP_SETTINGS', inspectorOpen: open });
      }
    },

    async readDocumentContent(path: string): Promise<string> {
      const proj = this.currentProject;
      if (!proj || !path) return '';
      const send = getBridgeApi()?.sendCommand;
      if (!send) return '';
      const res = await send({
        id: `docread-${Date.now()}`,
        type: 'PROJECT_DOCUMENT_READ',
        projectId: proj.projectId,
        path,
      });
      if (res.ok && res.data) {
        return (res.data as { content?: string }).content ?? '';
      }
      return `Failed to read ${path}: ${res.error ?? 'Unknown error'}`;
    },

    openChecklistDetail(checklistId: string) {
      const chk = this.currentProject?.checklists.find((c) => c.id === checklistId);
      const label = chk ? `Chk: ${chk.subject.slice(0, 18)}` : `Chk: ${checklistId}`;
      this.activeDetailTarget = {
        detailKind: 'checklist',
        entityId: checklistId,
        title: label,
      };
      if (this.workspaceViewMode === 'simple') {
        this.simpleDetailOpen = true;
        return;
      }
      if (this.workspaceViewMode === 'advanced') {
        this.advancedDeckTab = 'detail';
        return;
      }
      this.openMdiTab('detail', label, {
        detailKind: 'checklist',
        entityId: checklistId,
      });
    },

    openMilestoneDetail(milestoneId: string) {
      const ms = this.currentProject?.milestones.find((m) => m.id === milestoneId);
      const label = ms ? `MS: ${(ms.title || ms.id).slice(0, 18)}` : `MS: ${milestoneId}`;
      this.activeDetailTarget = {
        detailKind: 'milestone',
        entityId: milestoneId,
        title: label,
      };
      if (this.workspaceViewMode === 'simple') {
        this.simpleDetailOpen = true;
        return;
      }
      if (this.workspaceViewMode === 'advanced') {
        this.advancedDeckTab = 'detail';
        return;
      }
      this.openMdiTab('detail', label, {
        detailKind: 'milestone',
        entityId: milestoneId,
      });
    },

    openActivityDetail(sessionId: string, eventSeq: number, title?: string) {
      const label = title ? `Act #${eventSeq}: ${title.slice(0, 16)}` : `Activity #${eventSeq}`;
      this.activeDetailTarget = {
        detailKind: 'activity',
        sessionId,
        eventSeq,
        entityId: `${sessionId}:${eventSeq}`,
        title: label,
      };
      if (this.workspaceViewMode === 'simple') {
        this.simpleDetailOpen = true;
        return;
      }
      if (this.workspaceViewMode === 'advanced') {
        this.advancedDeckTab = 'detail';
        return;
      }
      this.openMdiTab('detail', label, {
        detailKind: 'activity',
        sessionId,
        eventSeq,
        entityId: `${sessionId}:${eventSeq}`,
      });
    },

    closeSimpleDetail() {
      this.simpleDetailOpen = false;
    },

    closeAdvancedDetail() {
      this.activeDetailTarget = null;
      if (this.advancedDeckTab === 'detail') {
        this.advancedDeckTab = 'watch';
      }
    },

    pushPreviewConsoleLog(level: 'warn' | 'error', message: string) {
      this.previewConsoleLogs.push({ level, message: message.slice(0, 500), timestamp: Date.now() });
      if (this.previewConsoleLogs.length > 100) {
        this.previewConsoleLogs.splice(0, this.previewConsoleLogs.length - 100);
      }
    },

    async refreshDeliverables(projectId?: string | null) {
      if (projectId === undefined) projectId = this.activeProjectId;
      if (!projectId) return null;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return null;
      const res = await send({ id: `dlv-ls-${Date.now()}`, type: 'DELIVERABLE_LIST', projectId });
      if (res.ok && res.data && this.activeProjectId === projectId) {
        const d = res.data as DeliverableDiscoveryResult & { verifications?: DeliverableVerificationResult[] };
        this.deliverableDiscovery = {
          entries: d.entries ?? [],
          testFiles: d.testFiles ?? [],
          packageScripts: d.packageScripts ?? {},
          suggestedEntry: d.suggestedEntry,
          suggestedVerificationEntry: d.suggestedVerificationEntry,
          suggestedTestCommand: d.suggestedTestCommand,
          suggestedBuildCommand: d.suggestedBuildCommand,
          suggestedLintCommand: d.suggestedLintCommand,
          primaryProfile: d.primaryProfile,
          detectedProfiles: d.detectedProfiles,
          targets: d.targets,
          recommendedChecks: d.recommendedChecks,
          environment: d.environment,
          totalFiles: d.totalFiles ?? 0,
        };
        const proj = this.projects[projectId];
        if (proj && Array.isArray(d.verifications)) {
          const existingMap = new Map(proj.deliverableVerifications.map((v) => [v.id, v.screenshotDataUrl]));
          proj.deliverableVerifications = d.verifications.map((v) => ({
            ...v,
            screenshotDataUrl: v.screenshotDataUrl ?? existingMap.get(v.id),
          }));
        }
        return this.deliverableDiscovery;
      }
      return null;
    },

    async fetchDeliverableBundle(entryPath?: string): Promise<{ entryPath: string; bundledHtml: string } | null> {
      if (entryPath && !/\.html?$/i.test(entryPath)) return null;
      const proj = this.currentProject;
      const send = getBridgeApi()?.sendCommand;
      if (!proj || !send) return null;
      const res = await send({
        id: `dlv-bdl-${Date.now()}`,
        type: 'DELIVERABLE_PREVIEW_BUNDLE',
        projectId: proj.projectId,
        entryPath: entryPath || undefined,
      });
      if (res.ok && res.data) {
        const d = res.data as { entryPath: string; bundledHtml: string };
        return d;
      }
      return null;
    },

    async loadDeliverablePreview(entryPath?: string) {
      if (entryPath && !/\.html?$/i.test(entryPath)) {
        await this.loadDeliverableAssetPreview(entryPath);
        return;
      }
      const projectId = this.activeProjectId;
      const bdl = await this.fetchDeliverableBundle(entryPath);
      if (bdl && this.activeProjectId === projectId) {
        this.previewAsset = null;
        this.previewEntryPath = bdl.entryPath;
        this.previewHtml = bdl.bundledHtml;
      }
    },

    async loadDeliverableAssetPreview(relPath: string): Promise<DeliverableAssetPreview | null> {
      const proj = this.currentProject;
      const send = getBridgeApi()?.sendCommand;
      if (!proj || !send || !relPath) return null;
      const res = await send({
        id: `dlv-ast-${Date.now()}`,
        type: 'DELIVERABLE_ASSET_PREVIEW',
        projectId: proj.projectId,
        path: relPath,
      });
      if (res.ok && res.data && this.activeProjectId === proj.projectId) {
        const asset = res.data as DeliverableAssetPreview;
        this.previewHtml = '';
        this.previewEntryPath = asset.path;
        this.previewAsset = asset;
        return asset;
      }
      return null;
    },

    async verifyDeliverable(options: {
      profile?: VerificationProfileKind;
      entryPath?: string;
      buildCommand?: string;
      lintCommand?: string;
      testCommand?: string;
      runTests?: boolean;
      captureScreenshot?: boolean;
      timeoutMs?: number;
      assertions?: Array<{ label?: string; selector?: string; click?: boolean; expectExists?: boolean; expectText?: string }>;
      artifactChecks?: unknown[];
      cliChecks?: unknown[];
      serviceCheck?: Record<string, unknown>;
      emulatorCheck?: Record<string, unknown>;
    } = {}): Promise<DeliverableVerificationResult | null> {
      const proj = this.currentProject;
      const send = getBridgeApi()?.sendCommand;
      if (!proj || !send) return null;
      this.verifyingDeliverable = true;
      try {
        const res = await send({
          id: `dlv-ver-${Date.now()}`,
          type: 'DELIVERABLE_VERIFY',
          projectId: proj.projectId,
          profile: options.profile,
          entryPath: options.entryPath,
          buildCommand: options.buildCommand,
          lintCommand: options.lintCommand,
          testCommand: options.testCommand,
          runTests: options.runTests ?? true,
          captureScreenshot: options.captureScreenshot ?? true,
          timeoutMs: options.timeoutMs,
          assertions: options.assertions,
          artifactChecks: options.artifactChecks,
          cliChecks: options.cliChecks,
          serviceCheck: options.serviceCheck,
          emulatorCheck: options.emulatorCheck,
        });
        if (res.ok && res.data) {
          const result = res.data as DeliverableVerificationResult;
          const idx = proj.deliverableVerifications.findIndex((v) => v.id === result.id);
          if (idx >= 0) proj.deliverableVerifications[idx] = result;
          else proj.deliverableVerifications.push(result);
          return result;
        }
        return null;
      } finally {
        this.verifyingDeliverable = false;
      }
    },

    openDeliverablePreview(entryPath?: string) {
      if (entryPath) this.previewEntryPath = entryPath;
      if (this.workspaceViewMode === 'simple') {
        void this.setWorkspaceViewMode('advanced');
        this.setAdvancedDeckTab('preview');
      } else if (this.workspaceViewMode === 'advanced') {
        this.setAdvancedDeckTab('preview');
      } else {
        this.openMdiTab('preview', translate(this.locale, 'tabs.preview'));
      }
      void this.refreshDeliverables();
      void this.loadDeliverablePreview(entryPath || this.previewEntryPath || undefined);
    },

    async handleWidgetAction(action: InteractiveWidgetAction) {
      switch (action.actionType) {
        case 'send-prompt':
          if (action.prompt) await this.sendPrompt(action.prompt);
          break;
        case 'preview-deliverable':
          this.openDeliverablePreview(action.entryPath);
          break;
        case 'verify-deliverable': {
          const godot = /(?:^|[\\/])project\.godot$/i.test(action.entryPath ?? '');
          this.verificationTarget = action.entryPath && this.activeProjectId
            ? { projectId: this.activeProjectId, path: action.entryPath } : null;
          this.openDeliverablePreview(godot ? undefined : action.entryPath);
          await this.verifyDeliverable({
            entryPath: action.entryPath,
            testCommand: action.testCommand,
            runTests: true,
            captureScreenshot: !godot,
          });
          break;
        }
        case 'sync-workspace':
          await this.syncWorkspaceToSource();
          break;
        case 'open-detail':
          if (action.detailKind === 'checklist' && action.entityId) {
            this.openChecklistDetail(action.entityId);
          } else if (action.detailKind === 'milestone' && action.entityId) {
            this.openMilestoneDetail(action.entityId);
          }
          break;
        case 'open-tab':
          if (action.tabKind === 'preview') this.openDeliverablePreview(action.entryPath);
          else if (action.tabKind) this.openMdiTab(action.tabKind, action.tabKind);
          break;
      }
    },

    setAdvancedDeckTab(tab: AdvancedDeckTab) {
      this.advancedDeckTab = tab;
      if (tab === 'capabilities') {
        void this.refreshCapabilities();
      } else if (tab === 'inspector') {
        void this.refreshInspectorSession();
      } else if (tab === 'preview') {
        void this.refreshDeliverables();
        void this.loadDeliverablePreview(this.previewEntryPath || undefined);
      }
    },

    async setWorkspaceViewMode(mode: WorkspaceViewMode) {
      this.workspaceViewMode = mode;
      this.simpleDetailOpen = false;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `app-vm-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          workspaceViewMode: mode,
        });
      }
    },

    openMdiTab(
      kind: MdiTabKind,
      title: string,
      options: {
        sessionId?: string;
        detailKind?: DetailTabKind;
        entityId?: string;
        eventSeq?: number;
        targetGroupId?: string;
        closable?: boolean;
      } = {},
    ) {
      const proj = this.currentProject;
      if (!proj) return;
      if (this.workspaceViewMode === 'advanced') {
        if (options.sessionId && kind === 'observer') {
          this.selectedObserverSessionId = options.sessionId;
        }
        if (kind === 'detail' && options.detailKind) {
          this.activeDetailTarget = {
            detailKind: options.detailKind,
            entityId: options.entityId,
            sessionId: options.sessionId,
            eventSeq: options.eventSeq,
            title,
          };
          this.advancedDeckTab = 'detail';
          return;
        }
        if (
          kind === 'watch' ||
          kind === 'pipeline' ||
          kind === 'memory' ||
          kind === 'inspector' ||
          kind === 'explorer' ||
          kind === 'observer' ||
          kind === 'capabilities' ||
          kind === 'preview'
        ) {
          this.setAdvancedDeckTab(kind);
          return;
        }
        if (kind === 'chat') {
          return;
        }
      } else if (this.workspaceViewMode === 'simple') {
        if (options.sessionId && kind === 'observer') {
          this.selectedObserverSessionId = options.sessionId;
        }
        if (
          kind === 'watch' ||
          kind === 'pipeline' ||
          kind === 'memory' ||
          kind === 'inspector' ||
          kind === 'explorer' ||
          kind === 'observer' ||
          kind === 'capabilities' ||
          kind === 'preview'
        ) {
          void this.setWorkspaceViewMode('advanced');
          this.setAdvancedDeckTab(kind);
          return;
        }
        if (kind === 'chat') {
          return;
        }
      }
      const groupId = options.targetGroupId ?? proj.activeGroupId;
      const group = proj.mdiGroups.find((g) => g.groupId === groupId) ?? proj.mdiGroups[0];
      if (!group) return;

      const tabId =
        kind === 'detail'
          ? `tab-detail-${options.detailKind ?? 'item'}-${options.entityId ?? options.sessionId ?? 'x'}${options.eventSeq !== undefined ? `-${options.eventSeq}` : ''}`
          : options.sessionId
            ? `tab-${kind}-${options.sessionId}`
            : `tab-${kind}`;
      const existingInGroup = group.tabs.find((t) => t.id === tabId);
      if (existingInGroup) {
        group.activeTabId = existingInGroup.id;
        proj.activeGroupId = group.groupId;
        if (options.sessionId && kind === 'observer') this.selectedObserverSessionId = options.sessionId;
        return;
      }

      const newTab: MdiTab = {
        id: tabId,
        kind,
        title,
        closable: options.closable ?? kind !== 'chat',
        sessionId: options.sessionId,
        detailKind: options.detailKind,
        entityId: options.entityId,
        eventSeq: options.eventSeq,
      };
      group.tabs.push(newTab);
      group.activeTabId = newTab.id;
      proj.activeGroupId = group.groupId;
      if (options.sessionId) this.selectedObserverSessionId = options.sessionId;
      this.persistProjectLayout();
    },

    activateMdiTab(groupId: string, tabId: string) {
      const proj = this.currentProject;
      if (!proj) return;
      const group = proj.mdiGroups.find((g) => g.groupId === groupId);
      if (!group) return;
      group.activeTabId = tabId;
      proj.activeGroupId = groupId;
      const tab = group.tabs.find((t) => t.id === tabId);
      if (tab?.sessionId) {
        this.selectedObserverSessionId = tab.sessionId;
      }
      this.persistProjectLayout();
    },

    closeMdiTab(groupId: string, tabId: string) {
      const proj = this.currentProject;
      if (!proj) return;
      const gIdx = proj.mdiGroups.findIndex((g) => g.groupId === groupId);
      if (gIdx < 0) return;
      const group = proj.mdiGroups[gIdx]!;
      const tIdx = group.tabs.findIndex((t) => t.id === tabId);
      if (tIdx < 0 || !group.tabs[tIdx]!.closable) return;

      group.tabs.splice(tIdx, 1);
      if (group.tabs.length === 0 && proj.mdiGroups.length > 1) {
        proj.mdiGroups.splice(gIdx, 1);
        proj.activeGroupId = proj.mdiGroups[0]!.groupId;
        this.persistProjectLayout();
        return;
      }
      if (group.activeTabId === tabId) {
        const next = group.tabs[Math.min(tIdx, group.tabs.length - 1)];
        group.activeTabId = next?.id ?? null;
      }
      this.persistProjectLayout();
    },

    splitMdiTabRight(fromGroupId: string, tabId: string) {
      const proj = this.currentProject;
      if (!proj) return;
      const fromGroup = proj.mdiGroups.find((g) => g.groupId === fromGroupId);
      const tab = fromGroup?.tabs.find((t) => t.id === tabId);
      if (!tab) return;

      const newGroupId = `grp-${Date.now()}`;
      const clonedTab: MdiTab = { ...tab, closable: true };
      proj.mdiGroups.push({
        groupId: newGroupId,
        tabs: [clonedTab],
        activeTabId: clonedTab.id,
      });
      proj.activeGroupId = newGroupId;
      this.persistProjectLayout();
    },

    moveMdiTab(fromGroupId: string, tabId: string, toGroupId: string) {
      const proj = this.currentProject;
      if (!proj || fromGroupId === toGroupId) return;
      const fromGroupIdx = proj.mdiGroups.findIndex((g) => g.groupId === fromGroupId);
      const toGroup = proj.mdiGroups.find((g) => g.groupId === toGroupId);
      if (fromGroupIdx < 0 || !toGroup) return;
      const fromGroup = proj.mdiGroups[fromGroupIdx]!;
      const tIdx = fromGroup.tabs.findIndex((t) => t.id === tabId);
      if (tIdx < 0) return;

      const [tab] = fromGroup.tabs.splice(tIdx, 1);
      if (!tab) return;

      if (!toGroup.tabs.some((t) => t.id === tab.id)) {
        toGroup.tabs.push(tab);
      }
      toGroup.activeTabId = tab.id;
      proj.activeGroupId = toGroup.groupId;

      if (fromGroup.tabs.length === 0 && proj.mdiGroups.length > 1) {
        proj.mdiGroups.splice(fromGroupIdx, 1);
      } else if (fromGroup.activeTabId === tab.id) {
        fromGroup.activeTabId = fromGroup.tabs[0]?.id ?? null;
      }
      this.persistProjectLayout();
    },

    async setDarkMode(dark: boolean) {
      this.darkMode = dark;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `app-dm-${Date.now()}`, type: 'SET_APP_SETTINGS', darkMode: dark });
      }
    },

    async setLocale(locale: UiLocale) {
      this.locale = locale;
      if (typeof document !== 'undefined') {
        document.documentElement.lang = locale;
      }
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `app-loc-${Date.now()}`, type: 'SET_APP_SETTINGS', locale });
      }
    },

    async setAppLanguagePolicy(patch: { reportLanguage?: ReportLanguageSetting; thinkInEnglish?: boolean }) {
      if (patch.reportLanguage !== undefined) this.appReportLanguage = patch.reportLanguage;
      if (typeof patch.thinkInEnglish === 'boolean') this.appThinkInEnglish = patch.thinkInEnglish;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `app-lang-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          ...(patch.reportLanguage !== undefined ? { reportLanguage: patch.reportLanguage } : {}),
          ...(typeof patch.thinkInEnglish === 'boolean' ? { thinkInEnglish: patch.thinkInEnglish } : {}),
        });
      }
    },

    async setProjectLanguagePolicyOverride(patch: { reportLanguage?: ReportLanguageSetting | null; thinkInEnglish?: boolean | null }) {
      const proj = this.currentProject;
      if (!proj) return;
      if (patch.reportLanguage === null) delete proj.settingsOverride.reportLanguage;
      else if (patch.reportLanguage !== undefined) proj.settingsOverride.reportLanguage = patch.reportLanguage;
      if (patch.thinkInEnglish === null) delete proj.settingsOverride.thinkInEnglish;
      else if (typeof patch.thinkInEnglish === 'boolean') proj.settingsOverride.thinkInEnglish = patch.thinkInEnglish;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-lang-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          ...(patch.reportLanguage !== undefined ? { reportLanguage: patch.reportLanguage } : {}),
          ...(patch.thinkInEnglish !== undefined ? { thinkInEnglish: patch.thinkInEnglish } : {}),
        });
      }
    },

    async setAppDefaultModel(modelId: string) {
      if (!modelId) return;
      this.selectedModel = modelId;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `app-mdl-${Date.now()}`, type: 'SET_APP_SETTINGS', defaultModel: modelId });
      }
    },

    async setAppSessionCompactThresholdTokens(tokens: number) {
      const clamped = Math.max(4000, Math.min(900_000, Math.floor(tokens || 64_000)));
      this.appSessionCompactThresholdTokens = clamped;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `app-cmp-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          sessionCompactThresholdTokens: clamped,
        });
      }
    },

    async setProjectSessionCompactThresholdOverride(tokens: number | null) {
      const proj = this.currentProject;
      if (!proj) return;
      if (tokens === null) {
        delete proj.settingsOverride.sessionCompactThresholdTokens;
      } else {
        proj.settingsOverride.sessionCompactThresholdTokens = Math.max(4000, Math.min(900_000, Math.floor(tokens)));
      }
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-cmp-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          sessionCompactThresholdTokens: proj.settingsOverride.sessionCompactThresholdTokens ?? null,
        });
      }
    },

    async reassignSessionDefaultModels(includeExplicitOverrides = false) {
      const proj = this.currentProject;
      if (!proj) return null;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return null;
      const res = await send({
        id: `reassign-${Date.now()}`,
        type: 'SESSIONS_REASSIGN_DEFAULT_MODELS',
        projectId: proj.projectId,
        includeExplicitOverrides,
      });
      if (res.ok && res.data) {
        const d = res.data as { sessions?: SessionTimelineEntry[] };
        if (d.sessions) proj.sessions = d.sessions;
        return d.sessions ?? [];
      }
      return null;
    },

    async compactSession(sessionId: string) {
      const proj = this.currentProject;
      if (!proj || !sessionId) return null;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return null;
      const res = await send({
        id: `cmp-${Date.now()}`,
        type: 'SESSION_COMPACT',
        projectId: proj.projectId,
        sessionId,
      });
      if (res.ok && res.data) {
        const d = res.data as {
          session?: SessionTimelineEntry;
          memorySummary?: MemorySummaryState;
        };
        if (d.session) {
          const idx = proj.sessions.findIndex((s) => s.sessionId === sessionId);
          if (idx >= 0) proj.sessions[idx] = d.session;
        }
        if (d.memorySummary) proj.memorySummary = d.memorySummary;
        return d;
      }
      return null;
    },

    async setAppSandboxBackend(backend: string) {
      await this.setAppSandboxConfig({ backend: backend || 'auto' });
    },

    async setAppSandboxConfig(patch: Partial<SandboxConfigState>) {
      this.appSandboxConfig = { ...this.appSandboxConfig, ...patch };
      this.appSandboxBackend = this.appSandboxConfig.backend;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `app-sbx-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          sandboxBackend: this.appSandboxBackend,
          sandboxConfig: patch,
        });
      }
    },

    async setProjectSandboxBackendOverride(backend: string | null) {
      await this.setProjectSandboxConfigOverride({ backend: backend || null });
    },

    async setAppEmulatorProfile(arch: string, patch: Partial<EmulatorProfileState>) {
      const cur = this.appEmulatorConfig.profiles[arch] ?? {
        defaultMachine: arch === 'x86_64' ? 'q35' : 'virt',
        defaultAccel: 'auto' as const,
        defaultMemoryMb: 256,
      };
      this.appEmulatorConfig.profiles[arch] = { ...cur, ...patch };
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `app-emu-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          emulatorProfiles: { [arch]: patch },
        });
      }
    },

    async setProjectEmulatorProfileOverride(arch: string, patch: Partial<EmulatorProfileState> | null) {
      const proj = this.currentProject;
      if (!proj) return;
      proj.settingsOverride.emulatorConfig = proj.settingsOverride.emulatorConfig ?? {};
      proj.settingsOverride.emulatorConfig.profiles = proj.settingsOverride.emulatorConfig.profiles ?? {};
      if (patch === null) {
        delete proj.settingsOverride.emulatorConfig.profiles[arch];
      } else {
        proj.settingsOverride.emulatorConfig.profiles[arch] = {
          ...(proj.settingsOverride.emulatorConfig.profiles[arch] ?? {}),
          ...patch,
        };
      }
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-emu-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          emulatorProfiles: { [arch]: patch },
        });
      }
    },

    async addEmulatorImage(input: {
      scope: 'app' | 'project';
      name: string;
      arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
      kind: 'kernel' | 'bios-firmware' | 'disk-image' | 'initrd';
      path: string;
    }) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `emu-add-${Date.now()}`,
        type: 'EMULATOR_IMAGE_ADD',
        scope: input.scope,
        projectId: input.scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        name: input.name,
        arch: input.arch,
        kind: input.kind,
        path: input.path,
      });
      if (res.ok && res.data) {
        if (input.scope === 'project' && this.currentProject) {
          const d = res.data as { projectOverrides?: ProjectSettingsOverride };
          if (d.projectOverrides?.emulatorConfig) {
            this.currentProject.settingsOverride.emulatorConfig = d.projectOverrides.emulatorConfig;
          }
        } else {
          const d = res.data as { emulatorConfig?: EmulatorConfigState };
          if (d.emulatorConfig) this.appEmulatorConfig = d.emulatorConfig;
        }
      }
    },

    async removeEmulatorImage(scope: 'app' | 'project', imageId: string) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `emu-rm-${Date.now()}`,
        type: 'EMULATOR_IMAGE_REMOVE',
        scope,
        projectId: scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        imageId,
      });
      if (res.ok && res.data) {
        if (scope === 'project' && this.currentProject) {
          const d = res.data as { projectOverrides?: ProjectSettingsOverride };
          if (d.projectOverrides?.emulatorConfig) {
            this.currentProject.settingsOverride.emulatorConfig = d.projectOverrides.emulatorConfig;
          }
        } else {
          const d = res.data as { emulatorConfig?: EmulatorConfigState };
          if (d.emulatorConfig) this.appEmulatorConfig = d.emulatorConfig;
        }
      }
    },

    async setProjectSandboxConfigOverride(patch: {
      [K in keyof SandboxConfigState]?: SandboxConfigState[K] | null;
    }) {
      const proj = this.currentProject;
      if (!proj) return;
      proj.settingsOverride.sandboxConfig = proj.settingsOverride.sandboxConfig ?? {};
      for (const [k, v] of Object.entries(patch)) {
        const key = k as keyof SandboxConfigState;
        if (v === null || v === '') {
          delete proj.settingsOverride.sandboxConfig[key];
        } else if (v !== undefined) {
          (proj.settingsOverride.sandboxConfig as Record<string, unknown>)[key] = v;
        }
      }
      if (proj.settingsOverride.sandboxConfig.backend) {
        proj.settingsOverride.sandboxBackend = proj.settingsOverride.sandboxConfig.backend;
      } else {
        delete proj.settingsOverride.sandboxBackend;
      }
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-sbx-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          sandboxConfig: patch,
        });
      }
    },

    async setAppExecutionMode(mode: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION') {
      this.appExecutionMode = mode;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `app-em-${Date.now()}`, type: 'SET_APP_SETTINGS', executionMode: mode });
      }
      // Recompute effective executionMode for projects without an explicit override
      for (const proj of Object.values(this.projects)) {
        if (!proj.settingsOverride.executionMode) {
          proj.executionMode = mode;
        }
      }
    },

    async setProjectExecutionMode(mode: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION' | null) {
      const proj = this.currentProject;
      if (!proj) return;
      if (mode === null) {
        delete proj.settingsOverride.executionMode;
        proj.executionMode = this.appExecutionMode;
      } else {
        proj.settingsOverride.executionMode = mode;
        proj.executionMode = mode;
      }
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-em-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          executionMode: mode,
        });
      }
    },

    async setProjectDefaultModelOverride(modelId: string | null) {
      const proj = this.currentProject;
      if (!proj) return;
      if (modelId === null || modelId === '') delete proj.settingsOverride.defaultModel;
      else proj.settingsOverride.defaultModel = modelId;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-dm-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          defaultModel: modelId || null,
        });
      }
    },

    async setAppFeatureEnabled(featureId: string, enabled: boolean) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return false;
      const res = await send({
        id: `app-feat-${Date.now()}`,
        type: 'SET_APP_SETTINGS',
        enabledFeatures: { [featureId]: enabled },
      });
      if (!res.ok) return false;
      this.appEnabledFeatures[featureId] = enabled;
      const d = res.data as { builtinFeatures?: BuiltinFeatureEntry[] } | undefined;
      if (d?.builtinFeatures) this.builtinFeatures = d.builtinFeatures;
      await this.refreshCapabilities();
      return true;
    },

    async refreshSkills() {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `sk-ls-${Date.now()}`,
        type: 'SKILL_LIST',
        projectId: this.activeProjectId ?? undefined,
      });
      if (res.ok && res.data) {
        const d = res.data as { skills?: SkillCatalogEntry[] };
        if (d.skills) this.skillsCatalog = d.skills;
      }
    },

    async upsertSkill(input: {
      scope: 'app' | 'project';
      name: string;
      description: string;
      instructionsBody: string;
    }) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `sk-up-${Date.now()}`,
        type: 'SKILL_UPSERT',
        scope: input.scope,
        projectId: input.scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        name: input.name,
        description: input.description,
        instructionsBody: input.instructionsBody,
      });
      if (res.ok && res.data) {
        const d = res.data as { skills?: SkillCatalogEntry[] };
        if (d.skills) this.skillsCatalog = d.skills;
        await this.refreshCapabilities();
      }
    },

    async installSkillFromFolder(scope: 'app' | 'project', sourcePath: string) {
      const send = getBridgeApi()?.sendCommand;
      if (!send || !sourcePath.trim()) return;
      const res = await send({
        id: `sk-in-${Date.now()}`,
        type: 'SKILL_INSTALL',
        scope,
        projectId: scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        sourcePath: sourcePath.trim(),
      });
      if (res.ok && res.data) {
        const d = res.data as { skills?: SkillCatalogEntry[] };
        if (d.skills) this.skillsCatalog = d.skills;
        await this.refreshCapabilities();
      }
    },

    async removeSkill(skillId: string) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `sk-rm-${Date.now()}`,
        type: 'SKILL_REMOVE',
        skillId,
        projectId: this.activeProjectId ?? undefined,
      });
      if (res.ok && res.data) {
        const d = res.data as { skills?: SkillCatalogEntry[] };
        if (d.skills) this.skillsCatalog = d.skills;
        await this.refreshCapabilities();
      }
    },

    async setAppSkillEnabled(skillId: string, enabled: boolean) {
      this.appEnabledSkills[skillId] = enabled;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        const res = await send({
          id: `app-sk-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          enabledSkills: { [skillId]: enabled },
        });
        if (res.ok && res.data) {
          const d = res.data as { skills?: SkillCatalogEntry[] };
          if (d.skills) this.skillsCatalog = d.skills;
        }
        await this.refreshCapabilities();
      }
    },

    async setProjectSkillOverride(skillId: string, enabled: boolean | null) {
      const proj = this.currentProject;
      if (!proj) return;
      proj.settingsOverride.enabledSkills = proj.settingsOverride.enabledSkills ?? {};
      if (enabled === null) delete proj.settingsOverride.enabledSkills[skillId];
      else proj.settingsOverride.enabledSkills[skillId] = enabled;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-sk-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          enabledSkills: { [skillId]: enabled },
        });
        await this.refreshSkills();
        await this.refreshCapabilities();
      }
    },

    async refreshMethodologies() {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `m-ls-${Date.now()}`,
        type: 'METHODOLOGY_LIST',
        projectId: this.activeProjectId ?? undefined,
      });
      if (res.ok && res.data) {
        const d = res.data as { methodologies?: MethodologyCatalogEntry[] };
        if (d.methodologies) this.methodologiesCatalog = d.methodologies;
      }
    },

    async readMethodologyFile(methodologyId: string, relPath = 'METHODOLOGY.md'): Promise<{
      methodologyId: string;
      relPath: string;
      kind: 'entry' | 'example-doc' | 'example-file';
      content: string;
      revision: string;
      scope: string;
      outboundLinks: Array<{ label: string; targetPath: string; exists: boolean }>;
      availableFiles: Array<{ relPath: string; kind: 'entry' | 'example-doc' | 'example-file' }>;
    } | null> {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return null;
      const res = await send({
        id: `m-rd-${Date.now()}`,
        type: 'METHODOLOGY_READ_FILE',
        methodologyId,
        relPath,
        projectId: this.activeProjectId ?? undefined,
      });
      if (res.ok && res.data) {
        return res.data as {
          methodologyId: string;
          relPath: string;
          kind: 'entry' | 'example-doc' | 'example-file';
          content: string;
          revision: string;
          scope: string;
          outboundLinks: Array<{ label: string; targetPath: string; exists: boolean }>;
          availableFiles: Array<{ relPath: string; kind: 'entry' | 'example-doc' | 'example-file' }>;
        };
      }
      return null;
    },

    async upsertMethodology(input: {
      scope: 'app' | 'project';
      name: string;
      title?: string;
      description: string;
      tags?: string[];
      recommendedRoles?: string[];
      body: string;
      linkedFiles?: Array<{ relPath: string; content: string }>;
    }) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `m-up-${Date.now()}`,
        type: 'METHODOLOGY_UPSERT',
        scope: input.scope,
        projectId: input.scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        name: input.name,
        title: input.title,
        description: input.description,
        tags: input.tags ? [...input.tags] : undefined,
        recommendedRoles: input.recommendedRoles ? [...input.recommendedRoles] : undefined,
        body: input.body,
        linkedFiles: input.linkedFiles
          ? input.linkedFiles.map((f) => ({ relPath: f.relPath, content: f.content }))
          : undefined,
      });
      if (res.ok && res.data) {
        const d = res.data as { methodologies?: MethodologyCatalogEntry[] };
        if (d.methodologies) this.methodologiesCatalog = d.methodologies;
        await this.refreshCapabilities();
      }
    },

    async upsertMethodologyFile(input: {
      scope: 'app' | 'project';
      methodologyId: string;
      relPath: string;
      content: string;
    }) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `m-uf-${Date.now()}`,
        type: 'METHODOLOGY_UPSERT_FILE',
        scope: input.scope,
        projectId: input.scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        methodologyId: input.methodologyId,
        relPath: input.relPath,
        content: input.content,
      });
      if (res.ok && res.data) {
        const d = res.data as { methodologies?: MethodologyCatalogEntry[] };
        if (d.methodologies) this.methodologiesCatalog = d.methodologies;
      }
    },

    async removeMethodologyFile(input: {
      scope: 'app' | 'project';
      methodologyId: string;
      relPath: string;
    }) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `m-rf-${Date.now()}`,
        type: 'METHODOLOGY_REMOVE_FILE',
        scope: input.scope,
        projectId: input.scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        methodologyId: input.methodologyId,
        relPath: input.relPath,
      });
      if (res.ok && res.data) {
        const d = res.data as { methodologies?: MethodologyCatalogEntry[] };
        if (d.methodologies) this.methodologiesCatalog = d.methodologies;
      }
    },

    async installMethodologyFromFolder(scope: 'app' | 'project', sourcePath: string) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `m-in-${Date.now()}`,
        type: 'METHODOLOGY_INSTALL',
        scope,
        projectId: scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        sourcePath,
      });
      if (res.ok && res.data) {
        const d = res.data as { methodologies?: MethodologyCatalogEntry[] };
        if (d.methodologies) this.methodologiesCatalog = d.methodologies;
        await this.refreshCapabilities();
      }
    },

    async removeMethodology(scope: 'app' | 'project', methodologyId: string) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `m-rm-${Date.now()}`,
        type: 'METHODOLOGY_REMOVE',
        scope,
        projectId: scope === 'project' ? (this.activeProjectId ?? undefined) : undefined,
        methodologyId,
      });
      if (res.ok && res.data) {
        const d = res.data as { methodologies?: MethodologyCatalogEntry[] };
        if (d.methodologies) this.methodologiesCatalog = d.methodologies;
        await this.refreshCapabilities();
      }
    },

    async setAppMethodologyEnabled(methodologyId: string, enabled: boolean) {
      this.appEnabledMethodologies[methodologyId] = enabled;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        const res = await send({
          id: `app-m-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          enabledMethodologies: { [methodologyId]: enabled },
        });
        if (res.ok && res.data) {
          const d = res.data as { methodologies?: MethodologyCatalogEntry[] };
          if (d.methodologies) this.methodologiesCatalog = d.methodologies;
        }
        await this.refreshCapabilities();
      }
    },

    async setProjectMethodologyOverride(methodologyId: string, enabled: boolean | null) {
      const proj = this.currentProject;
      if (!proj) return;
      proj.settingsOverride.enabledMethodologies = proj.settingsOverride.enabledMethodologies ?? {};
      if (enabled === null) delete proj.settingsOverride.enabledMethodologies[methodologyId];
      else proj.settingsOverride.enabledMethodologies[methodologyId] = enabled;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-m-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          enabledMethodologies: { [methodologyId]: enabled },
        });
        await this.refreshMethodologies();
        await this.refreshCapabilities();
      }
    },

    async setProjectFeatureOverride(featureId: string, enabled: boolean | null) {
      const proj = this.currentProject;
      const send = getBridgeApi()?.sendCommand;
      if (!proj || !send) return false;
      const res = await send({
        id: `proj-feat-${Date.now()}`,
        type: 'SET_PROJECT_SETTINGS',
        projectId: proj.projectId,
        enabledFeatures: { [featureId]: enabled },
      });
      if (!res.ok) return false;
      proj.settingsOverride.enabledFeatures = proj.settingsOverride.enabledFeatures ?? {};
      if (enabled === null) {
        delete proj.settingsOverride.enabledFeatures[featureId];
      } else {
        proj.settingsOverride.enabledFeatures[featureId] = enabled;
      }
      await this.refreshCapabilities();
      return true;
    },

    async setProjectRoleModelOverride(role: string, modelId: string | null) {
      const proj = this.currentProject;
      if (!proj) return;
      if (modelId === null || modelId === '') delete proj.settingsOverride.roleModels[role];
      else proj.settingsOverride.roleModels[role] = modelId;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-rm-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          roleModels: { [role]: modelId || null },
        });
      }
    },

    async triggerDirectStop() {
      const proj = this.currentProject;
      if (!proj) return;
      proj.stopped = true;
      proj.safetyEpoch += 1;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `stop-${Date.now()}`,
          type: 'CONTROL_STOP',
          projectId: proj.projectId,
        });
      }
    },

    applyProviderStatus(status: ProviderStatus) {
      this.providers = {
        openai: Boolean(status.providers ? status.providers.openai : status.configured),
        anthropic: Boolean(status.providers?.anthropic),
        xai: Boolean(status.providers?.xai),
      };
      this.apiKeyConfigured = Object.values(this.providers).some(Boolean);
      if (status.providerMode) this.providerMode = status.providerMode;
      if (status.model) this.selectedModel = status.model;
      if (status.roleModels) {
        for (const role of Object.keys(this.roleModels)) {
          this.roleModels[role] = status.roleModels[role] ?? '';
        }
      }
      if (status.models) this.modelCatalog = status.models;
      this.catalogFromLiveApi = status.fromLiveApi ?? this.modelCatalog.some(m => m.source !== 'deterministic-fallback');
      this.catalogFallback = Boolean(status.catalogError);
    },

    async refreshModelCatalog(refresh = true) {
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const res = await send({
        id: `cat-${Date.now()}`,
        type: 'GET_MODEL_CATALOG',
        refresh,
      });
      if (res.ok && res.data) {
        const d = res.data as { models?: CatalogModelEntry[]; fromLiveApi?: boolean; error?: string };
        if (d.models) this.modelCatalog = d.models;
        this.catalogFromLiveApi = Boolean(d.fromLiveApi);
        this.catalogFallback = Boolean(d.error);
      }
    },

    async setRoleModel(role: string, modelId: string) {
      this.roleModels[role] = modelId;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `rm-${Date.now()}`, type: 'SET_ROLE_MODEL', role, modelId });
      }
    },

    async setSessionModel(sessionId: string, modelId: string) {
      const proj = this.currentProject;
      if (!proj) return;
      const sess = proj.sessions.find((s) => s.sessionId === sessionId);
      if (sess) {
        sess.modelId = modelId;
        sess.modelSource = 'explicit-override';
        sess.modelRationale = `User changed session model to ${modelId}`;
        sess.events.push({
          seq: sess.events.length + 1,
          kind: 'STATE',
          title: 'Model Overridden',
          summary: `Session model changed to ${modelId}`,
          detail: { modelId, source: 'explicit-override' },
          timestamp: Date.now(),
        });
      }
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `sm-${Date.now()}`,
          type: 'SET_SESSION_MODEL',
          projectId: proj.projectId,
          sessionId,
          modelId,
        });
      }
    },

    async openSessionWithCoordinatorAutoModel(
      sessionId: string,
      role: 'conversation' | 'coordinator' | 'executor' | 'reviewer' | 'reporter',
      riskTier: 'LOW' | 'STANDARD' | 'HIGH_ASSURANCE' = 'STANDARD',
    ) {
      const proj = this.currentProject;
      if (!proj) return;
      const send = getBridgeApi()?.sendCommand;
      let modelId = this.selectedModel;
      let modelSource: 'coordinator-auto' | 'explicit-override' = 'coordinator-auto';
      let modelRationale = `Auto-selected for ${role} (${riskTier})`;

      if (send) {
        const res = await send({
          id: `open-${Date.now()}`,
          type: 'OPEN_SESSION_WITH_AUTO_MODEL',
          projectId: proj.projectId,
          sessionId,
          role,
          riskTier,
        });
        if (res.ok && res.data) {
          const d = res.data as {
            modelId: string;
            source: 'coordinator-auto' | 'explicit-override';
            rationale: string;
          };
          modelId = d.modelId;
          modelSource = d.source;
          modelRationale = d.rationale;
        }
      }

      const now = Date.now();
      const procedureSteps: SessionTimelineEvent[] = [
        {
          seq: 1,
          kind: 'STATE',
          title: 'Session Admitted',
          summary: `Assigned role=${role}, tier=${riskTier}, ownershipEpoch=1`,
          detail: { role, riskTier, folderPath: proj.folderPath },
          timestamp: now,
        },
        {
          seq: 2,
          kind: 'PROCEDURE',
          title: 'Catalog Model Selection',
          summary: modelRationale,
          detail: { modelId, modelSource, riskTier },
          timestamp: now + 1,
        },
        {
          seq: 3,
          kind: 'PROCEDURE',
          title: 'Prompt Prefix & Bounds Composed',
          summary: `Composed cache-friendly prefix (Constitution → ${role} Contract → Project Conventions)`,
          detail: { toolProfile: `${role}-profile`, executionMode: 'RESTRICTED' },
          timestamp: now + 2,
        },
      ];

      const existing = proj.sessions.find((s) => s.sessionId === sessionId);
      if (existing) {
        existing.modelId = modelId;
        existing.modelSource = modelSource;
        existing.modelRationale = modelRationale;
        existing.events.push(...procedureSteps);
      } else {
        proj.sessions.push({
          sessionId,
          role,
          state: 'RUNNABLE',
          archived: false,
          modelId,
          modelSource,
          modelRationale,
          ownershipEpoch: 1,
          events: procedureSteps,
        });
      }
      this.selectedObserverSessionId = sessionId;
    },
  },
});
