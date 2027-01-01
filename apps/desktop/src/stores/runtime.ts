import { defineStore } from 'pinia';
import type {
  BuiltinFeatureEntry,
  CatalogModelEntry,
  ChatAttachment,
  ChatItem,
  ChatStepSummary,
  ChecklistInspectItem,
  EmulatorCapabilitiesState,
  EmulatorConfigState,
  EmulatorProfileState,
  MdiTab,
  MdiTabGroup,
  MdiTabKind,
  MilestoneInspectItem,
  ProjectSettingsOverride,
  ProjectUiState,
  RuntimeInternalSnapshot,
  SandboxConfigState,
  SessionTimelineEntry,
  SessionTimelineEvent,
  SkillCatalogEntry,
} from '../types/runtime';

export * from '../types/runtime';

type BridgeCommand = (req: { id: string; type: string; [k: string]: unknown }) => Promise<{
  ok: boolean;
  data?: unknown;
  error?: string;
}>;

function getBridgeApi():
  | {
      sendCommand: BridgeCommand;
      selectFolder?: () => Promise<string | null>;
      selectFile?: () => Promise<string | null>;
    }
  | undefined {
  return (
    window as unknown as {
      agentIdeaBridge?: {
        sendCommand: BridgeCommand;
        selectFolder?: () => Promise<string | null>;
        selectFile?: () => Promise<string | null>;
      };
    }
  ).agentIdeaBridge;
}

function createProjectState(
  projectId: string,
  name: string,
  folderPath: string,
  sourceKind: ProjectUiState['sourceKind'] = 'NEW',
): ProjectUiState {
  return {
    projectId,
    name,
    folderPath,
    sourceKind,
    executionMode: 'RESTRICTED',
    settingsOverride: { roleModels: {} },
    stopped: false,
    safetyEpoch: 1,
    messages: [],
    checklists: [],
    milestones: [],
    sessions: [],
    internalSnapshot: {
      asOfSeq: 0,
      pendingMutationsCount: 0,
      safetyEpoch: 1,
      ownershipEpochs: {},
      budgetUsedTokens: 0,
    },
    composerDraft: '',
    mdiGroups: [
      {
        groupId: 'grp-main',
        tabs: [
          { id: 'tab-chat', kind: 'chat', title: 'Chat', closable: false },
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
    storageKind: 'ephemeral' as 'safeStorage' | 'ephemeral',
    selectedModel: 'gpt-4.1-mini',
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
    modelCatalog: [
      {
        id: 'gpt-4.1-mini',
        ownedBy: 'openai',
        tierHint: 'fast',
        modalities: ['text', 'image', 'file'],
        source: 'deterministic-fallback',
      },
      {
        id: 'gpt-4.1',
        ownedBy: 'openai',
        tierHint: 'balanced',
        modalities: ['text', 'image', 'file'],
        source: 'deterministic-fallback',
      },
      {
        id: 'o4-mini',
        ownedBy: 'openai',
        tierHint: 'reasoning',
        modalities: ['text', 'image', 'file'],
        source: 'deterministic-fallback',
      },
    ] as CatalogModelEntry[],
    catalogFromLiveApi: false,
    roleModels: {
      conversation: '',
      coordinator: '',
      executor: '',
      reviewer: '',
      reporter: '',
    } as Record<string, string>,
    appEnabledFeatures: {} as Record<string, boolean>,
    appEnabledSkills: {} as Record<string, boolean>,
    builtinFeatures: [] as BuiltinFeatureEntry[],
    skillsCatalog: [] as SkillCatalogEntry[],
    connectionMessage: '' as string,
    projectError: '' as string,
    selectedObserverSessionId: null as string | null,
    inspectorOpen: true,
    darkMode: false,
    openProjectDialogVisible: false,
    trustedHostConfirmVisible: false,
    globalSettingsVisible: false,
    projectSettingsVisible: false,
    capabilitiesList: [] as Array<{
      id: string;
      kind: string;
      name: string;
      description: string;
      availability: string;
      effects: string;
      revision: string;
    }>,
    sandboxCapabilities: null as {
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
    } | null,
    replyToReportId: null as string | null,
    sendingChat: false,
  }),

  getters: {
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
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;

      const appRes = await send({ id: `app-${Date.now()}`, type: 'GET_APP_SETTINGS' });
      if (appRes.ok && appRes.data) {
        const a = appRes.data as {
          defaultModel?: string;
          executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
          sandboxBackend?: string;
          sandboxConfig?: Partial<SandboxConfigState>;
          sandboxCapabilities?: typeof this.sandboxCapabilities;
          emulatorConfig?: EmulatorConfigState;
          emulatorCapabilities?: EmulatorCapabilitiesState;
          darkMode?: boolean;
          roleModels?: Record<string, string>;
          enabledFeatures?: Record<string, boolean>;
          enabledSkills?: Record<string, boolean>;
          builtinFeatures?: BuiltinFeatureEntry[];
          skills?: SkillCatalogEntry[];
        };
        if (a.defaultModel) this.selectedModel = a.defaultModel;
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
        if (a.enabledFeatures) this.appEnabledFeatures = { ...a.enabledFeatures };
        if (a.enabledSkills) this.appEnabledSkills = { ...a.enabledSkills };
        if (a.builtinFeatures) this.builtinFeatures = a.builtinFeatures;
        if (a.skills) this.skillsCatalog = a.skills;
        if (a.roleModels) {
          for (const role of Object.keys(this.roleModels)) {
            this.roleModels[role] = a.roleModels[role] ?? '';
          }
        }
      }

      const statusRes = await send({ id: `st-${Date.now()}`, type: 'GET_PROVIDER_STATUS' });
      if (statusRes.ok && statusRes.data) {
        const d = statusRes.data as { configured?: boolean; providerMode?: string; model?: string };
        this.apiKeyConfigured = Boolean(d.configured);
        if (d.providerMode) this.providerMode = d.providerMode;
        if (d.model) this.selectedModel = d.model;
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
        this.projectError = '프로젝트를 시작하려면 폴더 경로를 지정해야 합니다.';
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
            effectiveSettings?: {
              projectOverrides?: ProjectSettingsOverride;
              effective?: { executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION' };
            };
          };
          const proj = this.projects[projectId]!;
          if (d.sessions) proj.sessions = d.sessions;
          if (d.effectiveSettings?.projectOverrides) {
            proj.settingsOverride = {
              defaultModel: d.effectiveSettings.projectOverrides.defaultModel,
              executionMode: d.effectiveSettings.projectOverrides.executionMode,
              sandboxBackend: d.effectiveSettings.projectOverrides.sandboxBackend,
              sandboxConfig: d.effectiveSettings.projectOverrides.sandboxConfig
                ? { ...d.effectiveSettings.projectOverrides.sandboxConfig }
                : undefined,
              roleModels: { ...(d.effectiveSettings.projectOverrides.roleModels ?? {}) },
              enabledFeatures: d.effectiveSettings.projectOverrides.enabledFeatures
                ? { ...d.effectiveSettings.projectOverrides.enabledFeatures }
                : undefined,
            };
          }
          if (d.effectiveSettings?.effective?.executionMode) {
            proj.executionMode = d.effectiveSettings.effective.executionMode;
          }
        }
      }
      await this.refreshProjectInspector(projectId);
      await this.refreshSkills();
    },

    async refreshProjectInspector(projectId = this.activeProjectId) {
      if (!projectId || !this.projects[projectId]) return;
      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      const snapRes = await send({
        id: `snap-${Date.now()}`,
        type: 'STATUS_SNAPSHOT',
        projectId,
      });
      if (snapRes.ok && snapRes.data) {
        const d = snapRes.data as {
          asOfSeq?: number;
          pendingMutationsCount?: number;
          safetyEpoch?: number;
          ownershipEpochs?: Record<string, number>;
          budgetUsedTokens?: number;
          persistenceMetrics?: RuntimeInternalSnapshot['persistenceMetrics'];
          checklistsFull?: ChecklistInspectItem[];
          activeChecklists?: ChecklistInspectItem[];
          milestones?: MilestoneInspectItem[];
          sessions?: SessionTimelineEntry[];
        };
        const proj = this.projects[projectId]!;
        proj.checklists = d.checklistsFull ?? d.activeChecklists ?? proj.checklists;
        if (d.milestones) proj.milestones = d.milestones;
        if (d.sessions) proj.sessions = d.sessions;
        proj.internalSnapshot = {
          asOfSeq: d.asOfSeq ?? 0,
          pendingMutationsCount: d.pendingMutationsCount ?? 0,
          safetyEpoch: d.safetyEpoch ?? proj.safetyEpoch,
          ownershipEpochs: d.ownershipEpochs ?? {},
          budgetUsedTokens: d.budgetUsedTokens ?? 0,
          persistenceMetrics: d.persistenceMetrics,
        };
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
          capabilities?: typeof this.capabilitiesList;
          sandboxCapabilities?: typeof this.sandboxCapabilities;
        };
        if (d.capabilities) this.capabilitiesList = d.capabilities;
        if (d.sandboxCapabilities) this.sandboxCapabilities = d.sandboxCapabilities;
      }
    },

    async sendPrompt(text: string, attachments: ChatAttachment[] = []) {
      const proj = this.currentProject;
      if (!proj || (!text.trim() && attachments.length === 0)) return;
      const replyRef = this.replyToReportId ?? undefined;
      proj.messages.push({
        id: `m-${Date.now()}`,
        role: 'user',
        text: replyRef ? `[Reply to ${replyRef}] ${text}` : text,
        attachments: attachments.length > 0 ? [...attachments] : undefined,
        timestamp: Date.now(),
      });
      proj.composerDraft = '';
      this.replyToReportId = null;

      const send = getBridgeApi()?.sendCommand;
      if (!send) return;
      this.sendingChat = true;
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
          const d = res.data as {
            replyText?: string;
            steps?: ChatStepSummary[];
            sessions?: SessionTimelineEntry[];
          };
          if (d.sessions) proj.sessions = d.sessions;
          if (d.replyText) {
            proj.messages.push({
              id: `fd-${Date.now()}`,
              role: 'assistant',
              text: d.replyText,
              steps: d.steps,
              timestamp: Date.now(),
            });
          }
          await this.refreshProjectInspector(proj.projectId);
        } else if (res.error) {
          proj.messages.push({
            id: `err-${Date.now()}`,
            role: 'assistant',
            text: `Error: ${res.error}`,
            timestamp: Date.now(),
          });
        }
      } finally {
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
        }
      } else {
        proj.stopped = false;
      }
    },

    discussInMainChat(refLabel: string) {
      const proj = this.currentProject;
      if (!proj) return;
      proj.composerDraft = `[Ref: ${refLabel}] ${proj.composerDraft}`;
      this.openMdiTab('chat', 'Chat');
    },

    openMdiTab(kind: MdiTabKind, title: string, options: { sessionId?: string; targetGroupId?: string; closable?: boolean } = {}) {
      const proj = this.currentProject;
      if (!proj) return;
      const groupId = options.targetGroupId ?? proj.activeGroupId;
      const group = proj.mdiGroups.find((g) => g.groupId === groupId) ?? proj.mdiGroups[0];
      if (!group) return;

      const tabId = options.sessionId ? `tab-${kind}-${options.sessionId}` : `tab-${kind}`;
      const existingInGroup = group.tabs.find((t) => t.id === tabId);
      if (existingInGroup) {
        group.activeTabId = existingInGroup.id;
        proj.activeGroupId = group.groupId;
        if (options.sessionId) this.selectedObserverSessionId = options.sessionId;
        return;
      }

      const newTab: MdiTab = {
        id: tabId,
        kind,
        title,
        closable: options.closable ?? kind !== 'chat',
        sessionId: options.sessionId,
      };
      group.tabs.push(newTab);
      group.activeTabId = newTab.id;
      proj.activeGroupId = group.groupId;
      if (options.sessionId) this.selectedObserverSessionId = options.sessionId;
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
        return;
      }
      if (group.activeTabId === tabId) {
        const next = group.tabs[Math.min(tIdx, group.tabs.length - 1)];
        group.activeTabId = next?.id ?? null;
      }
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
    },

    async setDarkMode(dark: boolean) {
      this.darkMode = dark;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `app-dm-${Date.now()}`, type: 'SET_APP_SETTINGS', darkMode: dark });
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
      this.appEnabledFeatures[featureId] = enabled;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        const res = await send({
          id: `app-feat-${Date.now()}`,
          type: 'SET_APP_SETTINGS',
          enabledFeatures: { [featureId]: enabled },
        });
        if (res.ok && res.data) {
          const d = res.data as { builtinFeatures?: BuiltinFeatureEntry[] };
          if (d.builtinFeatures) this.builtinFeatures = d.builtinFeatures;
        }
        await this.refreshCapabilities();
      }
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

    async setProjectFeatureOverride(featureId: string, enabled: boolean | null) {
      const proj = this.currentProject;
      if (!proj) return;
      proj.settingsOverride.enabledFeatures = proj.settingsOverride.enabledFeatures ?? {};
      if (enabled === null) {
        delete proj.settingsOverride.enabledFeatures[featureId];
      } else {
        proj.settingsOverride.enabledFeatures[featureId] = enabled;
      }
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({
          id: `proj-feat-${Date.now()}`,
          type: 'SET_PROJECT_SETTINGS',
          projectId: proj.projectId,
          enabledFeatures: { [featureId]: enabled },
        });
        await this.refreshCapabilities();
      }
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

    async saveOpenAiKey(apiKey: string, model: string) {
      const trimmed = apiKey.trim();
      if (!trimmed) return;
      this.selectedModel = model;
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        const res = await send({
          id: `key-${Date.now()}`,
          type: 'SET_OPENAI_API_KEY',
          apiKey: trimmed,
          model,
        });
        if (res.ok && res.data) {
          const d = res.data as {
            configured?: boolean;
            providerMode?: string;
            storageKind?: 'safeStorage' | 'ephemeral';
            models?: CatalogModelEntry[];
            fromLiveApi?: boolean;
            catalogError?: string;
          };
          this.apiKeyConfigured = Boolean(d.configured);
          this.providerMode = d.providerMode ?? 'OpenAIResponsesProvider (Live)';
          this.storageKind = d.storageKind ?? 'ephemeral';
          if (d.models) this.modelCatalog = d.models;
          this.catalogFromLiveApi = Boolean(d.fromLiveApi);
          this.connectionMessage = d.fromLiveApi
            ? `Saved (${this.storageKind}) · Loaded ${this.modelCatalog.length} models from OpenAI API`
            : `Saved (${this.storageKind})${d.catalogError ? ` · Catalog error: ${d.catalogError}` : ''}`;
        } else {
          this.connectionMessage = res.error ?? 'Failed to save key';
        }
      } else {
        this.apiKeyConfigured = true;
        this.providerMode = 'OpenAIResponsesProvider (Live)';
        this.connectionMessage = 'Configured in session (no Electron safeStorage in browser preview)';
      }
    },

    async clearOpenAiKey() {
      const send = getBridgeApi()?.sendCommand;
      if (send) {
        await send({ id: `clr-${Date.now()}`, type: 'CLEAR_OPENAI_API_KEY' });
      }
      this.apiKeyConfigured = false;
      this.providerMode = 'ScriptedTestProvider (Deterministic)';
      this.connectionMessage = 'Cleared; reverted to ScriptedTestProvider';
    },

    async testOpenAiConnection() {
      const send = getBridgeApi()?.sendCommand;
      if (!send) {
        this.connectionMessage = 'Connection test requires Electron + backend IPC';
        return;
      }
      this.connectionMessage = 'Testing connection...';
      const res = await send({
        id: `test-${Date.now()}`,
        type: 'TEST_OPENAI_CONNECTION',
        model: this.selectedModel,
      });
      this.connectionMessage = res.ok ? 'Connected to OpenAI API' : res.error ?? 'Connection failed';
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
        if (d.error) this.connectionMessage = `Catalog fallback (${d.error})`;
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
