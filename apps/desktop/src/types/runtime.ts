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
  artifactRefs?: string[];
  reportKind?: 'PROGRESS' | 'REVIEW' | 'BLOCKED' | 'FINAL';
  timestamp: number;
}

export type SessionEventKind = 'PROCEDURE' | 'MESSAGE' | 'TOOL' | 'ARTIFACT' | 'REVIEW' | 'STATE' | 'COMPACT';

export interface SessionCompactionSummary {
  compactedAt: number;
  fromContextEpoch: number;
  toContextEpoch: number;
  tokensBefore: number;
  tokensAfter: number;
  triggerReason: 'auto-threshold' | 'round-limit' | 'turn-boundary' | 'manual';
  lastCompletedAction: string;
  completedWork: string[];
  pendingNextSteps: string[];
  openRisksOrBlockers: string[];
  lessonsCommitted: number;
  recalledMemoryIds: string[];
  recalledMemoryHighlights: string[];
}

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
  modelSource: 'coordinator-auto' | 'coordinator-plan' | 'explicit-override';
  modelRationale: string;
  sandboxProfile?: {
    backend: string;
    allowNetwork: boolean;
    blastRadiusNote?: string;
  };
  ownershipEpoch: number;
  contextEpoch?: number;
  compactionCount?: number;
  reuseCount?: number;
  totalInputTokens?: number;
  totalCachedTokens?: number;
  totalOutputTokens?: number;
  cacheHitRatePct?: number;
  promptCacheKey?: string;
  lastInputTokens?: number;
  contextWindowTokens?: number;
  workingBudgetTokens?: number;
  lastCompactionSummary?: SessionCompactionSummary;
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
  targetChecklistGenerations?: Record<string, number>;
  assignedSessionId?: string;
  workGroupId: string;
  title?: string;
  description?: string;
  acceptanceCriteria?: string[];
  handoffRef?: string;
  reviewVerdict?: string;
  reviewSummary?: string;
  assignedModel?: string;
  modelSelectionRationale?: string;
  sandboxProfile?: {
    backend?: string;
    allowNetwork?: boolean;
    blastRadiusNote?: string;
  };
}

export interface ProjectDocumentEntry {
  path: string;
  category: 'checklist' | 'handoff' | 'report' | 'artifact';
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

export type MdiTabKind = 'chat' | 'observer' | 'pipeline' | 'watch' | 'memory' | 'detail' | 'capabilities' | 'settings' | 'inspector';

export type DetailTabKind = 'activity' | 'checklist' | 'milestone';

export type ReportLanguageSetting = 'auto' | 'en' | 'ko' | 'ja' | 'zh';

export interface MemoryEntryView {
  id: string;
  kind: string;
  content: string;
  validity: string;
  evidenceKind?: 'observed' | 'reported' | 'inferred' | 'hypothesis';
  confidence?: number;
  significance?: number;
  retentionClass?: string;
  createdAt?: number;
  memoryRevision?: number;
  agentId?: string;
  sourceRefs: string[];
  applicableWhen?: string[];
  supersededBy?: string;
}

export interface CognitiveSignalView {
  id: string;
  type: string;
  content: string;
  sourceRefs: string[];
  relevance?: number;
  confidence?: number;
  expectedUtility?: number;
  expiresAt?: number;
}

export interface MemorySummaryState {
  validityEpoch: number;
  totalCount?: number;
  countsByKind?: Record<string, number>;
  countsByValidity?: Record<string, number>;
  heads: Record<string, string>;
  entries: MemoryEntryView[];
  recentSignals: CognitiveSignalView[];
}

export interface RuntimePushEventPayload {
  kind: 'RUNTIME_EVENT';
  seq: number;
  projectId: string;
  reason: string;
  timestamp: number;
  snapshot: Record<string, unknown>;
}

export interface MdiTab {
  id: string;
  kind: MdiTabKind;
  title: string;
  closable: boolean;
  sessionId?: string;
  detailKind?: DetailTabKind;
  entityId?: string;
  eventSeq?: number;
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
  sessionCompactThresholdTokens?: number;
  executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
  reportLanguage?: ReportLanguageSetting;
  thinkInEnglish?: boolean;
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
  contextWindowTokens?: number;
  maxOutputTokens?: number;
  costTier?: 'low' | 'medium' | 'high';
  latencyTier?: 'fast' | 'moderate' | 'slow';
  recommendedFor?: string[];
  strengths?: string[];
  tradeoffs?: string[];
  source: 'openai-api' | 'deterministic-fallback';
}
