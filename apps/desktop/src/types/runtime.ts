export interface ChatAttachment {
  sha256?: string;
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

export interface InteractiveWidgetAction {
  label: string;
  style?: 'primary' | 'secondary' | 'danger';
  actionType: 'send-prompt' | 'preview-deliverable' | 'verify-deliverable' | 'sync-workspace' | 'open-detail' | 'open-tab';
  prompt?: string;
  entryPath?: string;
  testCommand?: string;
  detailKind?: 'checklist' | 'milestone';
  entityId?: string;
  tabKind?: 'watch' | 'pipeline' | 'memory' | 'inspector' | 'preview';
}

export type DecisionKind = 'question' | 'approval' | 'plan-review';

export interface DecisionResponse {
  decision: 'answer' | 'approve' | 'reject' | 'revise';
  choice?: string;
  comment?: string;
}

export interface DecisionHolds {
  pendingDecisionIds?: string[];
  rejectedDecisionIds?: string[];
}

export interface InteractiveUiWidget {
  id: string;
  kind: 'html' | 'actions' | 'metrics' | 'deliverable-preview' | DecisionKind;
  targets?: Array<{ kind: 'checklist' | 'milestone'; id: string; title: string }>;
  options?: string[];
  response?: DecisionResponse;
  stale?: boolean;
  title: string;
  description?: string;
  html?: string;
  height?: number;
  entryPath?: string;
  actions?: InteractiveWidgetAction[];
  items?: Array<{ label: string; value: string; status?: 'ok' | 'warn' | 'fail' | 'info'; detail?: string }>;
  table?: { columns: string[]; rows: string[][] };
  verificationId?: string;
}

export type VerificationProfileKind =
  | 'web'
  | 'cli'
  | 'api-service'
  | 'library'
  | 'desktop-gui'
  | 'firmware-os'
  | 'data-ml'
  | 'docs-assets';

export interface DiscoveredTarget {
  kind:
    | 'web-entry'
    | 'cli-entry'
    | 'service-entry'
    | 'test-suite'
    | 'build-manifest'
    | 'desktop-package'
    | 'firmware-image'
    | 'data-notebook'
    | 'doc-or-asset';
  path: string;
  language?: string;
  detail?: string;
}

export interface VerificationEnvironmentSummary {
  executionMode?: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
  sandboxBackend: string;
  allowNetwork?: boolean;
  browserVerifyAvailable: boolean;
  qemuArchitectures: string[];
  toolchains: Record<string, boolean>;
}

export interface CommandVerifyResult {
  command: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  exitCode?: number;
  stdout: string;
  stderr: string;
  durationMs?: number;
  backend?: string;
  reason?: string;
}

export interface ArtifactVerifyResult {
  label: string;
  path: string;
  status: 'PASS' | 'FAIL';
  exists: boolean;
  byteLength?: number;
  detectedFormat?: string;
  dimensions?: { width: number; height: number };
  archiveEntriesCount?: number;
  embeddedPeDetails?: string[];
  assertionResults: Array<{ label: string; passed: boolean; detail?: string }>;
}

export interface CliVerifyResult {
  label: string;
  command: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  exitCode?: number;
  stdout: string;
  stderr: string;
  durationMs?: number;
  backend?: string;
  assertionResults: Array<{ label: string; passed: boolean; detail?: string }>;
  reason?: string;
}

export interface ServiceVerifyResult {
  label: string;
  startCommand: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  ready: boolean;
  durationMs?: number;
  backend?: string;
  serverStderr?: string;
  requestResults: Array<{
    label: string;
    method: string;
    path: string;
    statusCode?: number;
    passed: boolean;
    detail?: string;
  }>;
  reason?: string;
}

export interface EmulatorVerifyResult {
  label: string;
  arch: string;
  accel?: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED' | 'UNAVAILABLE';
  serialOutput: string;
  durationMs?: number;
  backend?: string;
  assertionResults: Array<{ label: string; passed: boolean; detail?: string }>;
  reason?: string;
}

export interface DeliverableAssetPreview {
  path: string;
  kind: 'image' | 'markdown' | 'code' | 'binary';
  byteLength: number;
  detectedFormat?: string;
  mimeType?: string;
  dimensions?: { width: number; height: number };
  dataUrl?: string;
  text?: string;
  truncated?: boolean;
}

export interface DeliverableDiscoveryResult {
  entries: string[];
  testFiles: string[];
  packageScripts: Record<string, string>;
  suggestedEntry?: string;
  suggestedVerificationEntry?: string;
  suggestedTestCommand?: string;
  suggestedBuildCommand?: string;
  suggestedLintCommand?: string;
  primaryProfile?: VerificationProfileKind;
  detectedProfiles?: VerificationProfileKind[];
  targets?: DiscoveredTarget[];
  recommendedChecks?: string[];
  environment?: VerificationEnvironmentSummary;
  totalFiles: number;
}

export interface DeliverableVerificationResult {
  id: string;
  entryPath?: string;
  profile?: VerificationProfileKind;
  overallStatus: 'PASS' | 'WARN' | 'FAIL';
  staticChecks: {
    entryExists: boolean;
    missingAssets: string[];
    syntaxErrors: Array<{ file: string; message: string }>;
    inlinedAssetsCount: number;
    checkedFilesCount?: number;
    brokenLinks?: Array<{ file: string; target: string }>;
    incompleteReason?: string;
    godot?: {
      projectPath: string;
      projectSha256?: string;
      mainScenePath?: string;
      mainSceneSha256?: string;
      sourceStatus: 'FOUND' | 'INVALID' | 'UNRESOLVED';
      runtime: 'NOT_RUN';
      reason?: string;
    };
    detectedFormats?: string[];
  };
  buildRun?: CommandVerifyResult;
  lintRun?: CommandVerifyResult;
  testRun?: CommandVerifyResult;
  artifactResults?: ArtifactVerifyResult[];
  cliResults?: CliVerifyResult[];
  serviceResult?: ServiceVerifyResult;
  emulatorResult?: EmulatorVerifyResult;
  browserRun?: {
    status: 'PASS' | 'FAIL' | 'UNAVAILABLE';
    title?: string;
    visibleElements?: number;
    canvasCount?: number;
    svgCount?: number;
    textPreview?: string;
    consoleErrors: string[];
    pageErrors: string[];
    assertionResults: Array<{ label: string; passed: boolean; detail?: string }>;
    durationMs?: number;
    reason?: string;
  };
  screenshotPath?: string;
  screenshotDataUrl?: string;
  reportDocPath?: string;
  verifiedAt: number;
}

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant' | 'report';
  text: string;
  steps?: ChatStepSummary[];
  attachments?: ChatAttachment[];
  artifactRefs?: string[];
  uiWidgets?: InteractiveUiWidget[];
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
  triggerReason: 'auto-threshold' | 'round-limit' | 'turn-boundary' | 'manual' | 'guidance-change';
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
  toolInputAt?: number;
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

export interface ChecklistInspectItem extends DecisionHolds {
  id: string;
  subject: string;
  reasonId?: string;
  generation: number;
  state: string;
  activeDocumentRef?: string;
  specification?: { generation: number; sha256: string };
}

export interface MilestoneInspectItem extends DecisionHolds {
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
  budgetUsedTokens?: number;
  persistenceMetrics?: {
    queueDepth: number;
    highestContiguousAckedSeq: number;
    durableCount: number;
    journaledCount: number;
    backpressureCount: number;
  };
}

export type MdiTabKind = 'chat' | 'observer' | 'pipeline' | 'watch' | 'memory' | 'detail' | 'capabilities' | 'settings' | 'inspector' | 'explorer' | 'preview';

export type WorkspaceViewMode = 'simple' | 'advanced' | 'deep';

export type AdvancedDeckTab = 'watch' | 'pipeline' | 'memory' | 'inspector' | 'explorer' | 'observer' | 'capabilities' | 'preview' | 'detail';

export type DetailTabKind = 'activity' | 'checklist' | 'milestone';

export interface ActiveDetailTarget {
  detailKind: DetailTabKind;
  entityId?: string;
  sessionId?: string;
  eventSeq?: number;
  title: string;
}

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

export interface RecallActivityView {
  citedVia?: string;
  role: string;
  status: 'selected' | 'delivered' | 'cited';
  issuedAt: number;
  deliveredAt?: number;
  citedAt?: number;
}

export interface CognitiveSignalView extends Partial<RecallActivityView> {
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
  guidanceEntries?: MemoryEntryView[];
  recentSignals: CognitiveSignalView[];
  recallActivity?: RecallActivityView[];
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

export interface MethodologyLinkEdge {
  fromPath: string;
  label: string;
  toPath: string;
  exists: boolean;
}

export interface MethodologyFileNode {
  relPath: string;
  kind: 'entry' | 'example-doc' | 'example-file';
  sizeBytes: number;
  outboundLinks: Array<{ label: string; targetPath: string; exists: boolean }>;
}

export interface MethodologyCatalogEntry {
  id: string;
  slug: string;
  name: string;
  title: string;
  description: string;
  tags: string[];
  recommendedRoles: string[];
  revision: string;
  rootDir: string;
  entryPath: string;
  body: string;
  scope: 'builtin' | 'app' | 'project';
  isBuiltin: boolean;
  projectId?: string;
  overridesApp?: boolean;
  files: MethodologyFileNode[];
  links: MethodologyLinkEdge[];
  enabled: boolean;
  policySource: 'app-default' | 'project-override';
}

export interface InspectorFinding {
  title: string;
  severity: 'info' | 'warn' | 'critical';
  detail: string;
  suggestedAction: string;
}

export interface InspectorChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  steps?: Array<{ label: string; status: 'done' | 'failed'; summary?: string }>;
  findings?: InspectorFinding[];
  timestamp: number;
}

export interface InspectorEscalationRecord {
  id: string;
  title: string;
  summary: string;
  suggestedActions: string[];
  relatedIds: string[];
  docRef: string;
  status: 'QUEUED' | 'DELIVERED_TO_COORDINATOR';
  coordinatorReplyPreview?: string;
  createdAt: number;
}

export interface InspectorHealthSnapshot {
  totalSessions: number;
  runningCount: number;
  warmIdleCount: number;
  archivedCount: number;
  avgCacheHitPct: number;
  totalCachedTokens: number;
  totalInputTokens: number;
  openChecklists: number;
  blockedMilestones: string[];
  failedMilestones: string[];
  recentToolErrors: Array<{ sessionId: string; seq: number; title: string; summary: string }>;
  anomalies: Array<{
    severity: 'warn' | 'critical' | 'info';
    code: string;
    message: string;
    relatedId?: string;
  }>;
}

export interface InspectorSessionMeta {
  modelId?: string;
  totalInputTokens: number;
  totalCachedTokens: number;
  cacheHitRatePct: number;
  turns: number;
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
  enabledMethodologies?: Record<string, boolean>;
}

export const explorerTriggers = ['failure', 'tradeoff', 'assumption', 'review', 'opportunity'] as const;
export const explorerFocuses = ['implementation', 'architecture', 'framing', 'measurement', 'requirements', 'goal'] as const;
export const explorerFields = ['rejectIf', 'limit', 'source', 'mechanism', 'mapping', 'prediction', 'test'] as const;

export interface ExplorerSession {
  requestId: string;
  origin?: 'coordinator' | 'automatic';
  modelId: string;
  trigger: typeof explorerTriggers[number];
  focus: typeof explorerFocuses[number];
  timestamp: number;
  usage?: { inputTokens: number; outputTokens: number };
  result: {
    outcome: 'experiment' | 'question' | 'none';
    summary: string;
    question?: string;
    candidates: Array<Record<typeof explorerFields[number] | 'title', string>>;
  };
}

export interface ExplorerState {
  running: boolean;
  coordinatorModelId?: string;
  requestId?: string;
  session?: ExplorerSession;
}

export interface ProjectUiState {
  projectId: string;
  memorySummary?: MemorySummaryState;
  memoryGuidancePending?: boolean;
  // In-memory only. Never include the research brief in the project layout.
  explorer: {
    trigger: ExplorerSession['trigger'] | '';
    focus: ExplorerSession['focus'] | '';
    question: string;
    evidence: string;
    modelId: string;
    updates: number;
  };
  inspectorModelId?: string;
  name: string;
  folderPath: string;
  sourceKind: 'NEW' | 'LOCAL_FOLDER' | 'LOCAL_GIT';
  executionMode: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
  settingsOverride: ProjectSettingsOverride;
  stopped: boolean;
  safetyEpoch: number;
  messages: ChatItem[];
  decisionDrafts: Record<string, { choice: string; comment: string }>;
  checklists: ChecklistInspectItem[];
  milestones: MilestoneInspectItem[];
  sessions: SessionTimelineEntry[];
  deliverableVerifications: DeliverableVerificationResult[];
  internalSnapshot: RuntimeInternalSnapshot;
  composerDraft: string;
  mdiGroups: MdiTabGroup[];
  activeGroupId: string;
}

export type ApiProvider = 'openai' | 'anthropic' | 'xai';

export interface CatalogModelEntry {
  id: string;
  provider?: ApiProvider;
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
  source: 'openai-api' | 'anthropic-api' | 'xai-api' | 'deterministic-fallback';
}
