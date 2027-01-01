export interface ChatAttachment {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl?: string;
}

export interface ChatStepSummary {
  label: string;
  role: string;
  sessionId?: string;
  status: 'done' | 'running' | 'failed';
}

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant' | 'report';
  text: string;
  steps?: ChatStepSummary[];
  attachments?: ChatAttachment[];
  reportKind?: 'PROGRESS' | 'REVIEW' | 'BLOCKED' | 'FINAL';
  timestamp: number;
}

export type SessionEventKind = 'PROCEDURE' | 'MESSAGE' | 'TOOL' | 'ARTIFACT' | 'REVIEW' | 'STATE';

export interface SessionTimelineEvent {
  seq: number;
  kind: SessionEventKind;
  title: string;
  summary: string;
  detail?: unknown;
  timestamp: number;
}

export interface SessionTimelineEntry {
  sessionId: string;
  role: string;
  state: 'IDLE' | 'RUNNABLE' | 'RUNNING' | 'WAITING' | 'STOPPING' | 'CLOSED';
  archived: boolean;
  archivedAt?: number;
  modelId: string;
  modelSource: 'coordinator-auto' | 'explicit-override';
  modelRationale: string;
  ownershipEpoch: number;
  events: SessionTimelineEvent[];
}

export interface ChecklistInspectItem {
  id: string;
  subject: string;
  reasonId?: string;
  generation: number;
  state: string;
  activeDocumentRef?: string;
}

export interface MilestoneInspectItem {
  id: string;
  revision: number;
  state: string;
  dependencyIds: string[];
  assignedSessionId?: string;
  workGroupId: string;
}

export interface RuntimeInternalSnapshot {
  asOfSeq: number;
  pendingMutationsCount: number;
  safetyEpoch: number;
  ownershipEpochs: Record<string, number>;
  budgetUsedTokens: number;
  persistenceMetrics?: {
    queueDepth: number;
    highestContiguousAckedSeq: number;
    durableCount: number;
    journaledCount: number;
    backpressureCount: number;
  };
}

export type MdiTabKind = 'chat' | 'observer' | 'capabilities' | 'settings' | 'inspector';

export interface MdiTab {
  id: string;
  kind: MdiTabKind;
  title: string;
  closable: boolean;
  sessionId?: string;
}

export interface MdiTabGroup {
  groupId: string;
  tabs: MdiTab[];
  activeTabId: string | null;
}

export interface BuiltinFeatureEntry {
  id: string;
  featureKey: string;
  name: string;
  description: string;
  category?: 'model-capability' | 'core-tool' | 'emulator';
  companionSkillId?: string;
  effects: 'read' | 'write' | 'external';
  defaultEnabled: boolean;
  recommendedRoles: string[];
  enabled: boolean;
  source: 'app-default' | 'project-override';
}

export interface SkillCatalogEntry {
  id: string;
  name: string;
  description: string;
  revision: string;
  instructionsBody: string;
  scope: 'builtin' | 'app' | 'project';
  isBuiltin: boolean;
  projectId?: string;
  enabled: boolean;
  policySource: 'app-default' | 'project-override';
}

export interface SandboxConfigState {
  backend: string;
  allowNetwork: boolean;
  networkMode: 'none' | 'bridge' | 'host' | 'allowlist';
  allowedHosts: string;
  dnsServers: string;
  timeoutMs: number;
  memoryLimitMb: number;
  cpuLimit: number;
  dockerImage: string;
  readOnlySkillsMount: boolean;
  wslDistro: string;
  chrootRootfs: string;
  sandboxieBoxPrefix: string;
  vGpu: boolean;
  qemuArch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
  qemuAccel: 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg';
}

export interface EmulatorProfileState {
  defaultMachine: string;
  defaultAccel: 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg';
  defaultMemoryMb: number;
  defaultImageId?: string | null;
}

export interface EmulatorImageEntry {
  id: string;
  name: string;
  arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
  kind: 'kernel' | 'bios-firmware' | 'disk-image' | 'initrd';
  path: string;
  scope: 'app' | 'project';
}

export interface EmulatorConfigState {
  profiles: Record<string, EmulatorProfileState>;
  images: EmulatorImageEntry[];
}

export interface EmulatorCapabilitiesState {
  kvmAvailable: boolean;
  hvfAvailable: boolean;
  whpxAvailable: boolean;
  architectures: Array<{
    arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
    binary: string;
    available: boolean;
    defaultMachine: string;
  }>;
}

export interface ProjectSettingsOverride {
  defaultModel?: string;
  executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
  sandboxBackend?: string;
  sandboxConfig?: Partial<SandboxConfigState>;
  emulatorConfig?: {
    profiles?: Record<string, Partial<EmulatorProfileState>>;
    images?: EmulatorImageEntry[];
  };
  roleModels: Record<string, string>;
  enabledFeatures?: Record<string, boolean>;
  enabledSkills?: Record<string, boolean>;
}

export interface ProjectUiState {
  projectId: string;
  name: string;
  folderPath: string;
  sourceKind: 'NEW' | 'LOCAL_FOLDER' | 'LOCAL_GIT';
  executionMode: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
  settingsOverride: ProjectSettingsOverride;
  stopped: boolean;
  safetyEpoch: number;
  messages: ChatItem[];
  checklists: ChecklistInspectItem[];
  milestones: MilestoneInspectItem[];
  sessions: SessionTimelineEntry[];
  internalSnapshot: RuntimeInternalSnapshot;
  composerDraft: string;
  mdiGroups: MdiTabGroup[];
  activeGroupId: string;
}

export interface CatalogModelEntry {
  id: string;
  ownedBy: string;
  tierHint: 'fast' | 'balanced' | 'reasoning';
  modalities: Array<'text' | 'image' | 'file'>;
  source: 'openai-api' | 'deterministic-fallback';
}
