import { execFileSync } from 'node:child_process';
import type { DeskRequest, DeskResponse, DeskTarget } from '@agent-idea/contracts';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, relative, resolve } from 'node:path';
import vm from 'node:vm';
import { inspectGodotSource, isGodotProject, type GodotSourceEvidence } from './godot-verification.js';
import { extractZipEntryPrefix, inspectZipArchive } from './zip-inspector.js';
export { extractZipEntryPrefix, inspectZipArchive, type ZipEntryInfo } from './zip-inspector.js';
import {
  type ExecutionMode,
  type ToolGateway,
  type ToolGatewayContext,
  assertPathWithinRoot,
  detectEmulatorCapabilities,
  detectSystemSandbox,
  runFirmwareInQemuSandbox,
} from '@agent-idea/workspace';

export type InteractiveWidgetActionType =
  | 'send-prompt'
  | 'preview-deliverable'
  | 'verify-deliverable'
  | 'sync-workspace'
  | 'open-detail'
  | 'open-tab';

export interface InteractiveWidgetAction {
  label: string;
  style?: 'primary' | 'secondary' | 'danger';
  actionType: InteractiveWidgetActionType;
  prompt?: string;
  entryPath?: string;
  testCommand?: string;
  detailKind?: 'checklist' | 'milestone';
  entityId?: string;
  tabKind?: 'watch' | 'pipeline' | 'memory' | 'inspector' | 'preview';
}

export interface InteractiveWidgetMetricItem {
  label: string;
  value: string;
  status?: 'ok' | 'warn' | 'fail' | 'info';
  detail?: string;
}

export interface InteractiveUiWidget {
  id: string;
  kind: 'html' | 'actions' | 'metrics' | 'deliverable-preview' | DeskRequest['kind'];
  options?: string[];
  targets?: DeskTarget[];
  response?: DeskResponse;
  stale?: boolean;
  title: string;
  description?: string;
  html?: string;
  height?: number;
  entryPath?: string;
  actions?: InteractiveWidgetAction[];
  items?: InteractiveWidgetMetricItem[];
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

export type DiscoveredTargetKind =
  | 'web-entry'
  | 'cli-entry'
  | 'service-entry'
  | 'test-suite'
  | 'build-manifest'
  | 'desktop-package'
  | 'firmware-image'
  | 'data-notebook'
  | 'doc-or-asset';

export interface DiscoveredTarget {
  kind: DiscoveredTargetKind;
  path: string;
  language?: string;
  detail?: string;
}

export type VerificationToolchainName =
  | 'node'
  | 'npm'
  | 'pnpm'
  | 'python3'
  | 'pytest'
  | 'go'
  | 'cargo'
  | 'rustc'
  | 'gcc'
  | 'clang'
  | 'cmake'
  | 'make'
  | 'dotnet'
  | 'java'
  | 'mingw64'
  | 'mingw64_cpp'
  | 'windres'
  | 'wine'
  | 'makensis'
  | 'zip'
  | 'unzip';

export interface VerificationEnvironmentSummary {
  executionMode?: ExecutionMode;
  sandboxBackend: string;
  allowNetwork?: boolean;
  browserVerifyAvailable: boolean;
  qemuArchitectures: string[];
  toolchains: Record<VerificationToolchainName, boolean>;
}

export interface JsonPathAssertion {
  path: string;
  equals?: unknown;
  exists?: boolean;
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

export type ExpectedArtifactFormat =
  | 'json'
  | 'svg'
  | 'xml'
  | 'markdown'
  | 'png'
  | 'jpeg'
  | 'gif'
  | 'webp'
  | 'pdf'
  | 'wasm'
  | 'elf'
  | 'pe'
  | 'glb'
  | 'sqlite'
  | 'zip'
  | 'text';

export interface ArtifactVerifyCheck {
  label?: string;
  path: string;
  expectExists?: boolean;
  minBytes?: number;
  maxBytes?: number;
  expectFormat?: ExpectedArtifactFormat;
  expectContains?: string;
  expectRegex?: string;
  expectJsonPaths?: JsonPathAssertion[];
  checkRelativeLinks?: boolean;
  expectArchiveEntries?: string[];
  expectArchiveContainsPe?: boolean;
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

export interface CliVerifyCheck {
  label?: string;
  command: string;
  stdin?: string;
  expectExitCode?: number;
  expectStdoutContains?: string;
  expectStdoutRegex?: string;
  expectStderrContains?: string;
  expectStderrEmpty?: boolean;
  expectJsonStdout?: boolean;
  expectJsonPaths?: JsonPathAssertion[];
  expectFilesCreated?: string[];
  timeoutMs?: number;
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

export interface ServiceEndpointAssertion {
  label?: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  path: string;
  headers?: Record<string, string>;
  body?: string;
  expectStatus?: number;
  expectBodyContains?: string;
  expectJsonPaths?: JsonPathAssertion[];
  expectHeaders?: Record<string, string>;
}

export interface ServiceVerifyCheck {
  label?: string;
  startCommand: string;
  readyPath?: string;
  readyTimeoutMs?: number;
  portEnvVar?: string;
  requests: ServiceEndpointAssertion[];
  timeoutMs?: number;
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

export interface EmulatorVerifyCheck {
  label?: string;
  arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
  accel?: 'auto' | 'kvm' | 'hvf' | 'whpx' | 'tcg';
  machine?: string;
  memoryMb?: number;
  kernelPath?: string;
  biosOrFirmwarePath?: string;
  initrdPath?: string;
  drivePath?: string;
  appendArgs?: string;
  timeoutMs?: number;
  expectSerialContains?: string[];
  forbidSerialContains?: string[];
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
  primaryProfile: VerificationProfileKind;
  detectedProfiles: VerificationProfileKind[];
  targets: DiscoveredTarget[];
  recommendedChecks: string[];
  environment?: VerificationEnvironmentSummary;
  totalFiles: number;
}

export interface DeliverableBundleResult {
  entryPath: string;
  bundledHtml: string;
  inlinedAssets: string[];
  missingAssets: string[];
  syntaxErrors: Array<{ file: string; message: string }>;
  byteLength: number;
}

export interface BrowserVerifyAssertion {
  label?: string;
  selector?: string;
  click?: boolean;
  expectExists?: boolean;
  expectText?: string;
}

export interface HostBrowserVerifyRequest {
  html: string;
  assertions?: BrowserVerifyAssertion[];
  captureScreenshot?: boolean;
  timeoutMs?: number;
}

export interface HostBrowserVerifyResult {
  status: 'PASS' | 'FAIL' | 'UNAVAILABLE';
  title?: string;
  visibleElements?: number;
  canvasCount?: number;
  svgCount?: number;
  textPreview?: string;
  consoleErrors: string[];
  pageErrors: string[];
  assertionResults: Array<{ label: string; passed: boolean; detail?: string }>;
  screenshotBase64?: string;
  durationMs?: number;
  reason?: string;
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
    godot?: GodotSourceEvidence;
    detectedFormats?: string[];
  };
  buildRun?: CommandVerifyResult;
  lintRun?: CommandVerifyResult;
  testRun?: CommandVerifyResult;
  artifactResults?: ArtifactVerifyResult[];
  cliResults?: CliVerifyResult[];
  serviceResult?: ServiceVerifyResult;
  emulatorResult?: EmulatorVerifyResult;
  browserRun?: HostBrowserVerifyResult;
  screenshotPath?: string;
  screenshotDataUrl?: string;
  reportDocPath?: string;
  verifiedAt: number;
}

export type HostBrowserVerifyFn = (
  req: HostBrowserVerifyRequest,
) => Promise<HostBrowserVerifyResult>;

const ALLOWED_ACTION_TYPES = new Set<InteractiveWidgetActionType>([
  'send-prompt',
  'preview-deliverable',
  'verify-deliverable',
  'sync-workspace',
  'open-detail',
  'open-tab',
]);

const ALLOWED_TAB_KINDS = new Set(['watch', 'pipeline', 'memory', 'inspector', 'preview']);

export function normalizeInteractiveWidget(
  raw: Record<string, unknown>,
  idFallback: string,
): InteractiveUiWidget {
  const rawKind = String(raw.kind ?? raw.type ?? 'actions').toLowerCase();
  const kind: InteractiveUiWidget['kind'] =
    rawKind === 'html' || rawKind === 'metrics' || rawKind === 'deliverable-preview'
      ? rawKind
      : 'actions';
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : idFallback;
  const title =
    typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim().slice(0, 120)
      : kind === 'deliverable-preview'
        ? 'Deliverable Preview'
        : kind === 'metrics'
          ? 'Verification Summary'
          : kind === 'html'
            ? 'Interactive View'
            : 'Quick Actions';

  const widget: InteractiveUiWidget = {
    id,
    kind,
    title,
  };

  if (typeof raw.description === 'string' && raw.description.trim()) {
    widget.description = raw.description.trim().slice(0, 400);
  }
  if (typeof raw.html === 'string') {
    widget.html = raw.html.slice(0, 120_000);
  }
  if (typeof raw.height === 'number' && Number.isFinite(raw.height)) {
    widget.height = Math.max(120, Math.min(900, Math.round(raw.height)));
  }
  if (typeof raw.entryPath === 'string' && raw.entryPath.trim()) {
    widget.entryPath = raw.entryPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  }
  if (typeof raw.verificationId === 'string' && raw.verificationId.trim()) {
    widget.verificationId = raw.verificationId.trim();
  }

  if (Array.isArray(raw.actions)) {
    widget.actions = raw.actions
      .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
      .slice(0, 12)
      .map((a) => {
        const atRaw = String(a.actionType ?? a.type ?? 'send-prompt') as InteractiveWidgetActionType;
        const actionType: InteractiveWidgetActionType = ALLOWED_ACTION_TYPES.has(atRaw)
          ? atRaw
          : 'send-prompt';
        const styleRaw = String(a.style ?? 'secondary');
        const style: InteractiveWidgetAction['style'] =
          styleRaw === 'primary' || styleRaw === 'danger' ? styleRaw : 'secondary';
        const act: InteractiveWidgetAction = {
          label: String(a.label ?? 'Action').slice(0, 60),
          style,
          actionType,
        };
        if (typeof a.prompt === 'string') act.prompt = a.prompt.slice(0, 1000);
        if (typeof a.entryPath === 'string') act.entryPath = a.entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
        if (typeof a.testCommand === 'string') act.testCommand = a.testCommand.slice(0, 240);
        if (a.detailKind === 'checklist' || a.detailKind === 'milestone') act.detailKind = a.detailKind;
        if (typeof a.entityId === 'string') act.entityId = a.entityId.slice(0, 100);
        if (typeof a.tabKind === 'string' && ALLOWED_TAB_KINDS.has(a.tabKind)) {
          act.tabKind = a.tabKind as InteractiveWidgetAction['tabKind'];
        }
        return act;
      });
  }

  if (Array.isArray(raw.items)) {
    widget.items = raw.items
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .slice(0, 24)
      .map((it) => {
        const stRaw = String(it.status ?? 'info');
        const status: InteractiveWidgetMetricItem['status'] =
          stRaw === 'ok' || stRaw === 'warn' || stRaw === 'fail' ? stRaw : 'info';
        return {
          label: String(it.label ?? '').slice(0, 80),
          value: String(it.value ?? '').slice(0, 120),
          status,
          ...(typeof it.detail === 'string' ? { detail: it.detail.slice(0, 240) } : {}),
        };
      });
  }

  if (raw.table && typeof raw.table === 'object' && !Array.isArray(raw.table)) {
    const tbl = raw.table as Record<string, unknown>;
    if (Array.isArray(tbl.columns) && Array.isArray(tbl.rows)) {
      const columns = tbl.columns.map((c) => String(c).slice(0, 60)).slice(0, 12);
      const rows = tbl.rows
        .filter((r): r is unknown[] => Array.isArray(r))
        .slice(0, 100)
        .map((r) => r.slice(0, columns.length).map((cell) => String(cell ?? '').slice(0, 240)));
      widget.table = { columns, rows };
    }
  }

  return widget;
}

function isExternalOrSpecialUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('#')) return true;
  return /^(?:https?:|data:|blob:|mailto:|javascript:|\/\/)/i.test(trimmed);
}

function stripQueryAndHash(url: string): string {
  return url.split('#')[0]!.split('?')[0]!;
}

function getMimeTypeForAsset(relPath: string): string {
  switch (extname(relPath).toLowerCase()) {
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.ico':
      return 'image/x-icon';
    case '.css':
      return 'text/css';
    case '.js':
    case '.mjs':
      return 'text/javascript';
    default:
      return 'application/octet-stream';
  }
}

const TOOLCHAIN_PROBES: Array<{ name: VerificationToolchainName; bin: string; flag: string }> = [
  { name: 'node', bin: 'node', flag: '--version' },
  { name: 'npm', bin: 'npm', flag: '--version' },
  { name: 'pnpm', bin: 'pnpm', flag: '--version' },
  { name: 'python3', bin: 'python3', flag: '--version' },
  { name: 'pytest', bin: 'pytest', flag: '--version' },
  { name: 'go', bin: 'go', flag: 'version' },
  { name: 'cargo', bin: 'cargo', flag: '--version' },
  { name: 'rustc', bin: 'rustc', flag: '--version' },
  { name: 'gcc', bin: 'gcc', flag: '--version' },
  { name: 'clang', bin: 'clang', flag: '--version' },
  { name: 'cmake', bin: 'cmake', flag: '--version' },
  { name: 'make', bin: 'make', flag: '--version' },
  { name: 'dotnet', bin: 'dotnet', flag: '--version' },
  { name: 'java', bin: 'java', flag: '-version' },
  { name: 'mingw64', bin: 'x86_64-w64-mingw32-gcc', flag: '--version' },
  { name: 'mingw64_cpp', bin: 'x86_64-w64-mingw32-g++', flag: '--version' },
  { name: 'windres', bin: 'x86_64-w64-mingw32-windres', flag: '--version' },
  { name: 'wine', bin: 'wine', flag: '--version' },
  { name: 'makensis', bin: 'makensis', flag: '-VERSION' },
  { name: 'zip', bin: 'zip', flag: '-v' },
  { name: 'unzip', bin: 'unzip', flag: '-v' },
];

let cachedToolchains: Record<VerificationToolchainName, boolean> | null = null;

function probeToolchains(forceRefresh = false): Record<VerificationToolchainName, boolean> {
  if (cachedToolchains && !forceRefresh) return cachedToolchains;
  const result = {} as Record<VerificationToolchainName, boolean>;
  for (const probe of TOOLCHAIN_PROBES) {
    try {
      execFileSync(probe.bin, [probe.flag], { stdio: 'ignore', timeout: 1500 });
      result[probe.name] = true;
    } catch {
      result[probe.name] = false;
    }
  }
  cachedToolchains = result;
  return result;
}

export function detectVerificationEnvironment(opts?: {
  executionMode?: ExecutionMode;
  sandboxBackend?: string;
  allowNetwork?: boolean;
  browserVerifyAvailable?: boolean;
  forceRefresh?: boolean;
}): VerificationEnvironmentSummary {
  const toolchains = probeToolchains(opts?.forceRefresh);
  const sandbox = detectSystemSandbox();
  let qemuArchitectures: string[] = [];
  try {
    qemuArchitectures = detectEmulatorCapabilities()
      .architectures.filter((a) => a.available)
      .map((a) => a.arch);
  } catch {
    qemuArchitectures = [];
  }
  return {
    executionMode: opts?.executionMode,
    sandboxBackend: opts?.sandboxBackend && opts.sandboxBackend !== 'auto' ? opts.sandboxBackend : sandbox.backend,
    ...(opts?.allowNetwork !== undefined ? { allowNetwork: opts.allowNetwork } : {}),
    browserVerifyAvailable: Boolean(opts?.browserVerifyAvailable),
    qemuArchitectures,
    toolchains,
  };
}

export interface BinaryFormatInfo {
  format: string;
  detail?: string;
  dimensions?: { width: number; height: number };
}

export function inspectBinaryFormat(buf: Buffer, relPath = ''): BinaryFormatInfo {
  if (buf.length >= 24 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { format: 'png', dimensions: { width, height }, detail: `${width}x${height} PNG` };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { format: 'jpeg', detail: 'JPEG image' };
  }
  if (buf.length >= 10) {
    const head6 = buf.subarray(0, 6).toString('ascii');
    if (head6 === 'GIF87a' || head6 === 'GIF89a') {
      const width = buf.readUInt16LE(6);
      const height = buf.readUInt16LE(8);
      return { format: 'gif', dimensions: { width, height }, detail: `${width}x${height} GIF` };
    }
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { format: 'webp', detail: 'WebP image' };
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { format: 'pdf', detail: 'PDF document' };
  }
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d) {
    return { format: 'wasm', detail: 'WebAssembly binary' };
  }
  if (buf.length >= 5 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    const bits = buf[4] === 2 ? '64-bit' : buf[4] === 1 ? '32-bit' : 'unknown-bit';
    return { format: 'elf', detail: `ELF ${bits} executable/object` };
  }
  if (buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a) {
    if (buf.length >= 0x40) {
      const peOffset = buf.readUInt32LE(0x3c);
      if (peOffset >= 0x40 && peOffset + 26 <= buf.length) {
        const sig = buf.subarray(peOffset, peOffset + 4);
        if (sig[0] === 0x50 && sig[1] === 0x45 && sig[2] === 0x00 && sig[3] === 0x00) {
          const machine = buf.readUInt16LE(peOffset + 4);
          const machineLabel =
            machine === 0x8664 ? 'AMD64' : machine === 0x014c ? 'x86' : machine === 0xaa64 ? 'ARM64' : `0x${machine.toString(16)}`;
          const optMagic = buf.readUInt16LE(peOffset + 24);
          const peKind = optMagic === 0x20b ? 'PE32+' : optMagic === 0x10b ? 'PE32' : 'PE';
          let subsysLabel = '';
          const subsysOffset = peOffset + 24 + 68;
          if (subsysOffset + 2 <= buf.length) {
            const subsys = buf.readUInt16LE(subsysOffset);
            if (subsys === 2) subsysLabel = ' Windows GUI';
            else if (subsys === 3) subsysLabel = ' Windows Console';
          }
          return { format: 'pe', detail: `${peKind} ${machineLabel}${subsysLabel} executable` };
        }
      }
    }
    return { format: 'pe', detail: 'Windows PE/MZ executable' };
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'glTF') {
    return { format: 'glb', detail: 'glTF 2.0 binary (GLB)' };
  }
  if (buf.length >= 16 && buf.subarray(0, 16).toString('ascii') === 'SQLite format 3\0') {
    return { format: 'sqlite', detail: 'SQLite 3 database' };
  }
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return { format: 'zip', detail: 'ZIP archive' };
  }
  const ext = extname(relPath).toLowerCase();
  if (ext === '.svg') return { format: 'svg', detail: 'SVG vector image' };
  if (ext === '.json' || ext === '.ipynb') return { format: 'json', detail: 'JSON document' };
  if (ext === '.md' || ext === '.markdown') return { format: 'markdown', detail: 'Markdown document' };
  if (ext === '.xml') return { format: 'xml', detail: 'XML document' };
  if (['.txt', '.js', '.mjs', '.cjs', '.ts', '.py', '.go', '.rs', '.c', '.h', '.cpp', '.hpp', '.css', '.html', '.htm', '.yaml', '.yml', '.toml', '.sql', '.csv', '.sh'].includes(ext)) {
    return { format: 'text', detail: `${ext.slice(1).toUpperCase()} text` };
  }
  return { format: 'binary', detail: 'Binary file' };
}

export function checkXmlOrSvgWellFormed(text: string, requireSvgRoot = false): { valid: boolean; reason?: string } {
  const cleaned = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '');
  const trimmed = cleaned.trim();
  if (!trimmed) return { valid: false, reason: 'Empty XML/SVG document' };
  if (requireSvgRoot && !/<svg\b/i.test(trimmed)) {
    return { valid: false, reason: 'Missing <svg> root element' };
  }
  const tagRegex = /<\/?([a-zA-Z_][\w:.-]*)\b([^>]*?)(\/?)>/g;
  const stack: string[] = [];
  let match: RegExpExecArray | null;
  let sawAnyTag = false;
  while ((match = tagRegex.exec(cleaned)) !== null) {
    sawAnyTag = true;
    const raw = match[0] ?? '';
    const tag = (match[1] ?? '').toLowerCase();
    const selfClose = match[3] === '/';
    const isClosing = raw.startsWith('</');
    if (isClosing) {
      const top = stack.pop();
      if (top !== tag) {
        return { valid: false, reason: `Mismatched closing tag </${tag}> (expected </${top ?? 'none'}>)` };
      }
    } else if (!selfClose) {
      stack.push(tag);
    }
  }
  if (!sawAnyTag) return { valid: false, reason: 'No XML tags found' };
  if (stack.length > 0) {
    return { valid: false, reason: `Unclosed tag(s): ${stack.slice(-3).join(', ')}` };
  }
  return { valid: true };
}

export function checkMarkdownRelativeLinks(
  workspaceRoot: string,
  mdRelPath: string,
  text: string,
): Array<{ file: string; target: string }> {
  const broken: Array<{ file: string; target: string }> = [];
  const withoutFences = text.replace(/```[\s\S]*?```/g, '');
  const linkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match: RegExpExecArray | null;
  const seen = new Set<string>();
  const baseDir = posix.dirname(mdRelPath.replace(/\\/g, '/'));
  while ((match = linkRe.exec(withoutFences)) !== null) {
    const rawTarget = (match[1] ?? '').trim().replace(/^<|>$/g, '');
    if (!rawTarget || isExternalOrSpecialUrl(rawTarget)) continue;
    const cleanTarget = stripQueryAndHash(rawTarget);
    if (!cleanTarget || seen.has(cleanTarget)) continue;
    seen.add(cleanTarget);
    try {
      const decoded = decodeURIComponent(cleanTarget);
      const resolvedRel = decoded.startsWith('/')
        ? posix.normalize(decoded.replace(/^\/+/, ''))
        : posix.normalize(posix.join(baseDir, decoded));
      const abs = assertPathWithinRoot(workspaceRoot, resolvedRel);
      if (!existsSync(abs)) {
        broken.push({ file: mdRelPath, target: rawTarget });
      }
    } catch {
      broken.push({ file: mdRelPath, target: rawTarget });
    }
  }
  return broken;
}

const HTML_LINK_BYTES = 1024 * 1024;
const HTML_LINK_PAGES = 32;
const HTML_LINK_COUNT = 2048;

function decodeHtmlAttribute(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (original, ref: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (!ref.startsWith('#')) return named[ref.toLowerCase()] ?? original;
    const code = ref[1]?.toLowerCase() === 'x' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : original;
  });
}

// Inspect literal HTML navigation only. Preview injection and script strings
// must not manufacture anchors or links in the submitted document.
function htmlNavigation(source: string) {
  const anchors = new Set<string>();
  const links = new Set<string>();
  let hasBase = false;
  const tags = /<!--[\s\S]*?(?:-->|$)|<([a-z][\w:-]*)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
  let tag: RegExpExecArray | null;
  while ((tag = tags.exec(source))) {
    const name = tag[1]?.toLowerCase();
    if (!name) continue;
    const attrs = /\s([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
    for (const attr of (tag[2] ?? '').matchAll(attrs)) {
      const key = attr[1]!.toLowerCase();
      if (key !== 'id' && key !== 'name' && key !== 'href') continue;
      const value = decodeHtmlAttribute(attr[2] ?? attr[3] ?? attr[4] ?? '');
      if (key === 'id' || (name === 'a' && key === 'name')) anchors.add(value);
      if (key === 'href' && name === 'base') hasBase = true;
      if (key === 'href' && (name === 'a' || name === 'area')) {
        const href = value.trim();
        if (href && !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) links.add(href);
      }
    }
    if (['script', 'style', 'textarea', 'title', 'template'].includes(name)) {
      const end = new RegExp('</' + name + '\\s*>', 'ig');
      end.lastIndex = tags.lastIndex;
      if (!end.exec(source)) break;
      tags.lastIndex = end.lastIndex;
    }
  }
  return { anchors, links, hasBase };
}

function checkHtmlLinks(gw: ToolGateway, readGrant: ToolGatewayContext, entry: string, source: string) {
  const broken: Array<{ file: string; target: string }> = [];
  if (Buffer.byteLength(source) > HTML_LINK_BYTES) return { broken, incomplete: true };
  const { anchors, links, hasBase } = htmlNavigation(source);
  if (hasBase && links.size) return { broken, incomplete: true };
  const pages = new Map<string, Set<string>>([[posix.normalize(entry), anchors]]);
  const root = realpathSync(readGrant.workspaceRoot);
  let count = 0;
  for (const target of links) {
    if (++count > HTML_LINK_COUNT) return { broken, incomplete: true };
    const path = stripQueryAndHash(target);
    // Leave application routes, text directives and remote references to the browser.
    if (path && !/\.html?$/i.test(path)) continue;
    const hash = target.indexOf('#');
    const fragment = hash < 0 ? '' : target.slice(hash + 1).split(':~:')[0]!;
    if (!path && (!fragment || /^[!/]/.test(fragment))) continue;
    try {
      const rel = path ? decodeURIComponent(resolveLocalAssetPath(entry, path)) : entry;
      const page = posix.normalize(rel.replace(/\\/g, '/'));
      let ids = pages.get(page);
      if (!ids) {
        const abs = assertPathWithinRoot(root, page);
        if (!statSync(abs).isFile() || /(?:^|[\\/])(?:\.git|\.agent-idea|node_modules)(?:[\\/]|$)/i.test(relative(root, realpathSync(abs)))) {
          throw new Error('INVALID_DOCUMENT_TARGET');
        }
        if (!fragment) continue;
        if (pages.size >= HTML_LINK_PAGES) return { broken, incomplete: true };
        const bytes = gw.readWorkspaceBytes(readGrant, page, HTML_LINK_BYTES + 1);
        if (bytes.length > HTML_LINK_BYTES) return { broken, incomplete: true };
        ids = htmlNavigation(bytes.toString('utf8')).anchors;
        pages.set(page, ids);
      }
      const id = decodeURIComponent(fragment);
      if (id && !/^(?:top$|[!/])/i.test(id) && !ids.has(id)) broken.push({ file: entry, target });
    } catch {
      broken.push({ file: entry, target });
    }
  }
  return { broken, incomplete: false };
}

export function evaluateJsonPath(obj: unknown, dotPath: string): { exists: boolean; value: unknown } {
  const parts = dotPath
    .replace(/^\$\.?/, '')
    .split('.')
    .flatMap((seg) => seg.split(/\[(\d+)\]/).filter(Boolean));
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return { exists: false, value: undefined };
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return { exists: false, value: undefined };
      cur = cur[idx];
    } else if (typeof cur === 'object') {
      if (!(part in (cur as Record<string, unknown>))) return { exists: false, value: undefined };
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return { exists: false, value: undefined };
    }
  }
  return { exists: true, value: cur };
}

function readSafeText(absPath: string, maxBytes = 512_000): string | null {
  try {
    const st = statSync(absPath);
    if (st.size > maxBytes) return null;
    return readFileSync(absPath, 'utf8');
  } catch {
    return null;
  }
}

export function discoverDeliverables(
  workspaceRoot: string,
  envOpts?: {
    executionMode?: ExecutionMode;
    sandboxBackend?: string;
    allowNetwork?: boolean;
    browserVerifyAvailable?: boolean;
  },
): DeliverableDiscoveryResult {
  const SKIP_DIRS = new Set([
    '.git',
    '.godot',
    'node_modules',
    '.agent-idea',
    'target',
    '__pycache__',
    '.venv',
    '.mypy_cache',
    '.pytest_cache',
  ]);
  const files: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir) || files.length >= 400) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= 400) break;
      if (SKIP_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else {
        files.push(full.slice(workspaceRoot.length + 1).replace(/\\/g, '/'));
      }
    }
  };
  walk(workspaceRoot);

  const htmlEntries = files
    .filter((f) => /\.html?$/i.test(f))
    .sort((a, b) => {
      const rank = (p: string) => {
        if (/(?:preview|fixture|acceptance)/i.test(posix.basename(p))) return 6;
        if (p === 'index.html') return 0;
        if (p === 'dist/index.html') return 1;
        if (p === 'public/index.html') return 2;
        if (p.endsWith('/index.html')) return 3;
        return 4;
      };
      const dr = rank(a) - rank(b);
      return dr !== 0 ? dr : a.localeCompare(b);
    });

  const testFiles = files
    .filter(
      (f) =>
        /\.(?:test|spec)\.(?:m?js|ts)$/i.test(f) ||
        /(?:^|\/)test_[^/]+\.py$/i.test(f) ||
        /_test\.(?:py|go)$/i.test(f) ||
        /Tests?\.(?:cs|java)$/i.test(f),
    )
    .sort();

  const packageScripts: Record<string, string> = {};
  let pkgJson: {
    scripts?: Record<string, unknown>;
    bin?: unknown;
    dependencies?: Record<string, unknown>;
    devDependencies?: Record<string, unknown>;
  } | null = null;
  const pkgPath = join(workspaceRoot, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      pkgJson = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkgJson?.scripts && typeof pkgJson.scripts === 'object') {
        for (const [k, v] of Object.entries(pkgJson.scripts)) {
          if (typeof v === 'string') packageScripts[k] = v;
        }
      }
    } catch {
      pkgJson = null;
    }
  }

  const readManifest = (rel: string): string => {
    const abs = join(workspaceRoot, rel);
    return existsSync(abs) ? (readSafeText(abs, 128_000) ?? '') : '';
  };

  const hasFile = (re: RegExp) => files.some((f) => re.test(f));
  const targets: DiscoveredTarget[] = [];
  const pushTarget = (t: DiscoveredTarget) => {
    if (targets.length < 100 && !targets.some((x) => x.path === t.path && x.kind === t.kind)) {
      targets.push(t);
    }
  };

  const godotProjects = files.filter(isGodotProject).sort();
  const godotDefault = godotProjects.includes('project.godot')
    ? 'project.godot' : godotProjects.length === 1 ? godotProjects[0] : undefined;
  for (const path of godotProjects) {
    pushTarget({ kind: 'build-manifest', path, language: 'godot', detail: 'Godot project' });
  }
  for (const h of htmlEntries) {
    pushTarget({ kind: 'web-entry', path: h, language: 'html' });
  }
  for (const tf of testFiles) {
    const ext = extname(tf).slice(1).toLowerCase();
    pushTarget({ kind: 'test-suite', path: tf, language: ext });
  }
  for (const f of files) {
    const base = posix.basename(f);
    if (/^(?:package\.json|Cargo\.toml|go\.mod|pyproject\.toml|requirements\.txt|setup\.py|CMakeLists\.txt|Makefile|pom\.xml|build\.gradle(?:\.kts)?)$/i.test(base) || /\.csproj$/i.test(base)) {
      pushTarget({ kind: 'build-manifest', path: f, language: base });
    } else if (
      /\.(?:exe|msi|dmg|appimage|rc|vcxproj)$/i.test(f) ||
      /^(?:dist|release)\/.*\.zip$/i.test(f) ||
      /_windows\.go$/i.test(f) ||
      /(?:^|\/)desktop\/package\.py$/i.test(f) ||
      /(?:^|\/)electron-builder\.ya?ml$/i.test(f)
    ) {
      pushTarget({ kind: 'desktop-package', path: f, detail: extname(f).slice(1).toUpperCase() || base });
    } else if (/\.(?:elf|bin|img|iso|hex|uf2)$/i.test(f) || /^(?:linker\.ld|Kconfig)$/i.test(base)) {
      pushTarget({ kind: 'firmware-image', path: f, detail: extname(f).slice(1).toUpperCase() || base });
    } else if (/\.(?:ipynb|parquet)$/i.test(f)) {
      pushTarget({ kind: 'data-notebook', path: f, language: extname(f).slice(1).toLowerCase() });
    } else if (/(?:^|\/)(?:server|api)\.(?:m?js|ts|py|go)$/i.test(f) || /(?:^|\/)app\.py$/i.test(f)) {
      pushTarget({ kind: 'service-entry', path: f, language: extname(f).slice(1).toLowerCase() });
    } else if (/(?:^|\/)(?:cli)\.(?:m?js|ts|py|go|rs)$/i.test(f) || /(?:^|\/)main\.(?:py|rs|go|c|cpp)$/i.test(f) || /^cmd\/[^/]+\/main\.go$/i.test(f) || f === 'src/main.rs') {
      pushTarget({ kind: 'cli-entry', path: f, language: extname(f).slice(1).toLowerCase() });
    } else if (/\.(?:md|svg|png|jpe?g|webp|gif|glb|gltf|obj|pdf|sql|csv)$/i.test(f) && !f.startsWith('node_modules/')) {
      pushTarget({ kind: 'doc-or-asset', path: f, language: extname(f).slice(1).toLowerCase() });
    }
  }

  const pkgDepsText = JSON.stringify({ ...(pkgJson?.dependencies ?? {}), ...(pkgJson?.devDependencies ?? {}) });
  const pyprojectText = readManifest('pyproject.toml') + '\n' + readManifest('requirements.txt');
  const goModText = readManifest('go.mod');
  const cargoText = readManifest('Cargo.toml');

  const detectedProfiles: VerificationProfileKind[] = [];
  const addProfile = (p: VerificationProfileKind) => {
    if (!detectedProfiles.includes(p)) detectedProfiles.push(p);
  };

  if (hasFile(/\.(?:elf|bin|img|iso|hex|uf2)$/i) || hasFile(/(?:^|\/)(?:linker\.ld|Kconfig)$/i)) {
    addProfile('firmware-os');
  }
  const hasDesktopPackage =
    hasFile(/\.(?:exe|msi|dmg|appimage|rc|vcxproj)$/i) ||
    hasFile(/^(?:dist|release)\/.*(?:win|windows|amd64|x64|desktop).*\.zip$/i) ||
    hasFile(/_windows\.go$/i) ||
    hasFile(/(?:^|\/)desktop\/package\.py$/i) ||
    hasFile(/(?:^|\/)(?:tauri\.conf\.json|project\.godot|electron-builder\.ya?ml)$/i) ||
    hasFile(/^src-electron\//i);
  if (hasDesktopPackage) {
    addProfile('desktop-gui');
  }
  if (htmlEntries.length > 0) {
    addProfile('web');
  }
  if (!hasDesktopPackage && /"electron"\s*:/.test(pkgDepsText)) {
    addProfile('desktop-gui');
  }
  if (
    hasFile(/(?:^|\/)(?:server|api)\.(?:m?js|ts|py|go)$/i) ||
    hasFile(/(?:^|\/)app\.py$/i) ||
    /\b(?:express|fastify|hono|koa|nestjs|fastapi|flask|django|axum|actix-web|gin-gonic|echo)\b/i.test(
      `${pkgDepsText}\n${pyprojectText}\n${goModText}\n${cargoText}`,
    )
  ) {
    addProfile('api-service');
  }
  if (
    Boolean(pkgJson?.bin) ||
    hasFile(/(?:^|\/)cli\.(?:m?js|ts|py|go|rs)$/i) ||
    hasFile(/(?:^|\/)main\.(?:py|rs|go|c|cpp)$/i) ||
    hasFile(/^cmd\/[^/]+\/main\.go$/i) ||
    files.includes('src/main.rs')
  ) {
    addProfile('cli');
  }
  if (hasFile(/\.(?:ipynb|sql|csv|parquet)$/i)) {
    addProfile('data-ml');
  }
  if (
    files.includes('package.json') ||
    files.includes('Cargo.toml') ||
    files.includes('go.mod') ||
    files.includes('pyproject.toml') ||
    files.includes('CMakeLists.txt') ||
    files.includes('Makefile') ||
    hasFile(/\.csproj$/i) ||
    files.includes('pom.xml') ||
    hasFile(/^build\.gradle/i)
  ) {
    addProfile('library');
  }
  if (hasFile(/\.(?:md|svg|png|jpe?g|webp|gif|glb|gltf|obj|pdf)$/i)) {
    addProfile('docs-assets');
  }
  if (detectedProfiles.length === 0) {
    addProfile('docs-assets');
  }

  const primaryProfile: VerificationProfileKind = detectedProfiles[0]!;

  // Suggest test command (preserve npm test / node <test.js> priority for JS/Node projects)
  let suggestedTestCommand: string | undefined;
  const preferredJsTest = testFiles.find((t) => /\.(?:test|spec)\.m?js$/i.test(t) && !t.includes('baseline'))
    ?? testFiles.find((t) => /\.(?:test|spec)\.m?js$/i.test(t));
  if (packageScripts.test && !/no test specified/i.test(packageScripts.test)) {
    suggestedTestCommand = 'npm test';
  } else if (preferredJsTest) {
    suggestedTestCommand = `node ${preferredJsTest}`;
  } else if (files.includes('Cargo.toml')) {
    suggestedTestCommand = 'cargo test';
  } else if (files.includes('go.mod')) {
    suggestedTestCommand = 'go test ./...';
  } else if (
    (files.includes('pyproject.toml') || files.includes('requirements.txt') || testFiles.some((t) => t.endsWith('.py')))
  ) {
    const envs = probeToolchains();
    if (envs.pytest && (/pytest/i.test(pyprojectText) || testFiles.some((t) => t.endsWith('.py')))) {
      suggestedTestCommand = 'pytest -q';
    } else if (testFiles.some((t) => t.endsWith('.py'))) {
      suggestedTestCommand = 'python3 -m unittest discover';
    }
  } else if (files.includes('CMakeLists.txt')) {
    suggestedTestCommand = 'ctest --output-on-failure';
  } else if (files.includes('Makefile') && /^test\s*:/m.test(readManifest('Makefile'))) {
    suggestedTestCommand = 'make test';
  } else if (hasFile(/\.csproj$/i)) {
    suggestedTestCommand = 'dotnet test';
  } else if (files.includes('pom.xml')) {
    suggestedTestCommand = 'mvn test';
  } else if (files.includes('gradlew')) {
    suggestedTestCommand = './gradlew test';
  } else if (hasFile(/^build\.gradle/i)) {
    suggestedTestCommand = 'gradle test';
  }

  let suggestedBuildCommand: string | undefined;
  if (packageScripts.build) suggestedBuildCommand = 'npm run build';
  else if (files.includes('Cargo.toml')) suggestedBuildCommand = 'cargo build';
  else if (files.includes('go.mod')) suggestedBuildCommand = 'go build ./...';
  else if (files.includes('CMakeLists.txt')) suggestedBuildCommand = 'cmake --build build';
  else if (files.includes('Makefile')) suggestedBuildCommand = 'make';
  else if (hasFile(/\.csproj$/i)) suggestedBuildCommand = 'dotnet build';
  else if (files.includes('pom.xml')) suggestedBuildCommand = 'mvn -DskipTests package';

  let suggestedLintCommand: string | undefined;
  if (packageScripts.lint) suggestedLintCommand = 'npm run lint';
  else if (packageScripts.typecheck) suggestedLintCommand = 'npm run typecheck';
  else if (files.includes('Cargo.toml')) suggestedLintCommand = 'cargo check';
  else if (files.includes('go.mod')) suggestedLintCommand = 'go vet ./...';

  const recommendedChecks: string[] = [];
  const addRec = (r: string) => {
    if (!recommendedChecks.includes(r)) recommendedChecks.push(r);
  };
  for (const p of detectedProfiles) {
    if (p === 'web') {
      addRec('static-bundle');
      addRec('browser-dom-and-screenshot');
    } else if (p === 'cli') {
      addRec('cli-checks');
      addRec('test-suite');
    } else if (p === 'api-service') {
      addRec('service-contract');
      addRec('test-suite');
    } else if (p === 'library') {
      addRec('build-and-lint');
      addRec('test-suite');
    } else if (p === 'desktop-gui') {
      if (godotProjects.length) {
        addRec('godot-project-and-main-scene');
        addRec('independent-native-launch-required');
      }
      addRec('build-and-lint');
      addRec('test-suite');
      addRec('artifact-checks');
    } else if (p === 'firmware-os') {
      addRec('artifact-elf-bin-check');
      addRec('qemu-emulator-boot');
    } else if (p === 'data-ml') {
      addRec('notebook-json-static');
      addRec('artifact-checks');
    } else if (p === 'docs-assets') {
      addRec('markdown-links-and-assets');
      addRec('artifact-checks');
    }
  }

  const environment = envOpts ? detectVerificationEnvironment(envOpts) : undefined;

  return {
    entries: htmlEntries,
    testFiles,
    packageScripts,
    suggestedEntry: htmlEntries[0],
    // HTML preview and source verification can have different entry points.
    suggestedVerificationEntry: godotProjects.length ? godotDefault : htmlEntries[0],
    suggestedTestCommand,
    suggestedBuildCommand,
    suggestedLintCommand,
    primaryProfile,
    detectedProfiles,
    targets,
    recommendedChecks,
    ...(environment ? { environment } : {}),
    totalFiles: files.length,
  };
}

function checkJsSyntax(code: string, filename: string, isModule: boolean): { file: string; message: string } | null {
  try {
    // Syntax parse check only; never executes code
    new vm.Script(code, { filename });
    return null;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Node's vm.Script parses classic scripts; ignore module import/export grammar notices when type="module"
    if (
      isModule &&
      /(Cannot use import statement outside a module|Unexpected token 'export'|await is only valid in async)/i.test(
        message,
      )
    ) {
      return null;
    }
    return { file: filename, message };
  }
}

function resolveLocalAssetPath(entryRelPath: string, refUrl: string): string {
  const cleanRef = stripQueryAndHash(refUrl).trim();
  if (cleanRef.startsWith('/')) {
    return posix.normalize(cleanRef.replace(/^\/+/, ''));
  }
  const baseDir = posix.dirname(entryRelPath.replace(/\\/g, '/'));
  const joined = baseDir === '.' ? cleanRef : posix.join(baseDir, cleanRef);
  return posix.normalize(joined);
}

function escapeInlineScriptEnd(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

const PREVIEW_TELEMETRY_SNIPPET = `<script>
(function () {
  var errs = [];
  window.__agentVerifyErrors = errs;
  function send(level, msg) {
    try {
      var text = typeof msg === 'string' ? msg : String(msg);
      if (level === 'error') errs.push(text);
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ __agentPreviewLog: true, level: level, message: text }, '*');
      }
    } catch (_e) {}
  }
  function resolveAsset(raw) {
    var map = window.__agentAssetMap;
    if (!map || typeof raw !== 'string') return null;
    var trimmed = raw.trim();
    if (!trimmed || /^(?:https?:|data:|blob:|#|\\/\\/)/i.test(trimmed)) return null;
    var clean = trimmed.split('#')[0].split('?')[0].replace(/^\\.\\//, '').replace(/^\\/+/, '');
    return map[clean] || map[clean.split('/').pop()] || null;
  }
  function rewriteImg(el) {
    if (!el || el.tagName !== 'IMG') return;
    var raw = el.getAttribute('src');
    var mapped = resolveAsset(raw);
    if (mapped && raw !== mapped) {
      el.setAttribute('src', mapped);
    }
  }
  try {
    var origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, val) {
      if (this.tagName === 'IMG' && String(name).toLowerCase() === 'src') {
        var mapped = resolveAsset(String(val));
        if (mapped) return origSetAttr.call(this, name, mapped);
      }
      return origSetAttr.call(this, name, val);
    };
    var imgSrcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    if (imgSrcDesc && imgSrcDesc.set) {
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true,
        get: imgSrcDesc.get,
        set: function (val) {
          var mapped = resolveAsset(String(val));
          return imgSrcDesc.set.call(this, mapped || val);
        },
      });
    }
    window.addEventListener('DOMContentLoaded', function () {
      document.querySelectorAll('img').forEach(rewriteImg);
      if (typeof MutationObserver !== 'undefined') {
        var mo = new MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var m = mutations[i];
            if (m.type === 'attributes' && m.attributeName === 'src') rewriteImg(m.target);
            if (m.addedNodes) {
              for (var j = 0; j < m.addedNodes.length; j++) {
                var n = m.addedNodes[j];
                if (n && n.tagName === 'IMG') rewriteImg(n);
                else if (n && n.querySelectorAll) n.querySelectorAll('img').forEach(rewriteImg);
              }
            }
          }
        });
        mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
      }
    });
  } catch (_e) {}
  var origErr = console.error;
  var origWarn = console.warn;
  console.error = function () {
    send('error', Array.prototype.slice.call(arguments).map(function (a) { return a && a.stack ? a.stack : String(a); }).join(' '));
    return origErr.apply(console, arguments);
  };
  console.warn = function () {
    send('warn', Array.prototype.slice.call(arguments).map(String).join(' '));
    return origWarn.apply(console, arguments);
  };
  window.addEventListener('error', function (ev) {
    send('error', (ev && ev.message ? ev.message : 'Script error') + (ev && ev.lineno ? ' (line ' + ev.lineno + ')' : ''));
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    send('error', 'Unhandled rejection: ' + (r && r.message ? r.message : String(r)));
  });
})();
</script>`;

export function buildSelfContainedPreviewBundle(
  gw: ToolGateway,
  workspaceRoot: string,
  entryPath: string,
  readGrant: ToolGatewayContext,
): DeliverableBundleResult {
  return bundleWithSource(gw, workspaceRoot, entryPath, readGrant).bundle;
}

function bundleWithSource(
  gw: ToolGateway,
  workspaceRoot: string,
  entryPath: string,
  readGrant: ToolGatewayContext,
) {
  const images = new Map<string, string>();
  const readImage = (rel: string) => {
    const cached = images.get(rel);
    if (cached) return cached;
    const size = statSync(assertPathWithinRoot(workspaceRoot, rel)).size;
    const data = gw.readWorkspaceBytes(readGrant, rel, size);
    if (data.length !== size) throw new Error('PREVIEW_IMAGE_CHANGED_DURING_READ');
    const uri = `data:${getMimeTypeForAsset(rel)};base64,${data.toString('base64')}`;
    images.set(rel, uri);
    return uri;
  };
  const dynamicAssetMap: Record<string, string> = {};
  let mappedCount = 0;
  let remainingBytes = 30 * 512_000;
  const collectAssets = (dir: string) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (mappedCount >= 30) break;
      if (['.git', 'node_modules', '.agent-idea'].includes(ent.name)) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        collectAssets(full);
      } else if (ent.isFile() && IMAGE_EXTENSIONS.has(extname(ent.name).toLowerCase())) {
        try {
          const bytes = statSync(full).size;
          if (bytes > Math.min(8 * 1024 * 1024, remainingBytes)) continue;
          const rel = full.slice(workspaceRoot.length + 1).replace(/\\/g, '/');
          dynamicAssetMap[rel] = readImage(rel);
          remainingBytes -= bytes;
          mappedCount++;
        } catch {
          // A referenced asset will also be checked during HTML processing.
        }
      }
    }
  };
  const entry = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  assertPathWithinRoot(workspaceRoot, entry);
  const source = gw.readWorkspaceFile(readGrant, entry);
  collectAssets(workspaceRoot);
  const loadPage = (rel: string) => bundlePage(rel, gw.readWorkspaceFile(readGrant, rel), readImage, dynamicAssetMap, gw, readGrant);
  return { source, bundle: bundlePage(entry, source, readImage, dynamicAssetMap, gw, readGrant, loadPage) };
}

function bundlePage(
  entryPath: string,
  rawHtml: string,
  readImage: (path: string) => string,
  dynamicAssetMap: Record<string, string>,
  gw: ToolGateway,
  readGrant: ToolGatewayContext,
  loadFrame?: (path: string) => DeliverableBundleResult,
): DeliverableBundleResult {
  const normalizedEntry = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const inlinedAssets: string[] = Object.keys(dynamicAssetMap);
  const missingAssets: string[] = [];
  const syntaxErrors: Array<{ file: string; message: string }> = [];

  const recordAsset = (rel: string) => {
    if (!inlinedAssets.includes(rel)) inlinedAssets.push(rel);
  };
  const recordMissing = (rel: string) => {
    if (!missingAssets.includes(rel)) missingAssets.push(rel);
  };

  // A temporary file or srcdoc has no original base directory. Resolve a
  // bounded number of local child pages before inserting any script text.
  let frames = 0;
  let html = rawHtml.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<iframe\b([^>]*)>/gi, (tag, attrs?: string) => {
    if (!attrs || /\ssrcdoc\s*=/i.test(attrs)) return tag;
    const match = attrs.match(/\ssrc\s*=\s*["']([^"']+)["']/i);
    const src = match?.[1];
    if (!src || !match || isExternalOrSpecialUrl(src)) return tag;
    const path = resolveLocalAssetPath(normalizedEntry, src);
    if (!loadFrame || ++frames > 4 || !/\.html?$/i.test(path) ||
        /(?:^|\/)(?:\.git|\.agent-idea|node_modules)(?:\/|$)/i.test(path)) {
      recordMissing(path);
      return tag.replace(match[0], '');
    }
    try {
      const child = loadFrame(path);
      recordAsset(path);
      child.inlinedAssets.forEach(recordAsset);
      child.missingAssets.forEach(recordMissing);
      syntaxErrors.push(...child.syntaxErrors);
      const escaped = child.bundledHtml.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return tag.replace(match[0], () => ` srcdoc="${escaped}"`);
    } catch {
      recordMissing(path);
      return tag.replace(match[0], '');
    }
  });

  // 1. Inline relative local stylesheets: <link ... rel="stylesheet" ... href="...">
  html = html.replace(/<link\b([^>]*?)>/gi, (full, attrs: string) => {
    if (!/\brel\s*=\s*["']?stylesheet["']?/i.test(attrs)) return full;
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) return full;
    const href = hrefMatch[1]!;
    if (isExternalOrSpecialUrl(href)) return full;
    const relAsset = resolveLocalAssetPath(normalizedEntry, href);
    try {
      const css = gw.readWorkspaceFile(readGrant, relAsset).replace(
        /url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (original, _quote: string, src: string) => {
          if (isExternalOrSpecialUrl(src)) return original;
          const image = resolveLocalAssetPath(relAsset, src);
          if (!IMAGE_EXTENSIONS.has(extname(image).toLowerCase())) return original;
          try {
            const data = readImage(image);
            recordAsset(image);
            return `url("${data}")`;
          } catch {
            recordMissing(image);
            return original;
          }
        });
      recordAsset(relAsset);
      return `<style data-inlined-from="${relAsset}">\n${css}\n</style>`;
    } catch {
      recordMissing(relAsset);
      return full;
    }
  });

  // 2. Inline relative local images inside <img src="...">
  html = html.replace(/<img\b([^>]*?)>/gi, (full, attrs: string) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (!srcMatch) return full;
    const src = srcMatch[1]!;
    if (isExternalOrSpecialUrl(src)) return full;
    const relAsset = resolveLocalAssetPath(normalizedEntry, src);
    try {
      const dataUri = readImage(relAsset);
      recordAsset(relAsset);
      return full.replace(srcMatch[0]!, `src="${dataUri}"`);
    } catch {
      recordMissing(relAsset);
      return full;
    }
  });

  // 3. Inline relative local scripts and check JS syntax (both external & inline)
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs: string, body: string) => {
    const isModule = /\btype\s*=\s*["']?module["']?/i.test(attrs);
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (srcMatch) {
      const src = srcMatch[1]!;
      if (isExternalOrSpecialUrl(src)) return full;
      const relAsset = resolveLocalAssetPath(normalizedEntry, src);
      try {
        const js = gw.readWorkspaceFile(readGrant, relAsset);
        recordAsset(relAsset);
        const synErr = checkJsSyntax(js, relAsset, isModule);
        if (synErr) syntaxErrors.push(synErr);
        const cleanedAttrs = attrs.replace(/\bsrc\s*=\s*["'][^"']+["']/i, '').trim();
        const attrStr = cleanedAttrs ? ` ${cleanedAttrs}` : '';
        return `<script${attrStr} data-inlined-from="${relAsset}">\n${escapeInlineScriptEnd(js)}\n</script>`;
      } catch {
        recordMissing(relAsset);
        return full;
      }
    }
    if (body.trim()) {
      const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
      const scriptType = (typeMatch?.[1] ?? '').toLowerCase();
      const isJs =
        !scriptType ||
        scriptType === 'text/javascript' ||
        scriptType === 'application/javascript' ||
        scriptType === 'module';
      if (isJs) {
        const synErr = checkJsSyntax(body, `${normalizedEntry}#inline`, isModule);
        if (synErr) syntaxErrors.push(synErr);
      }
    }
    return full;
  });

  // 4. Share one per-bundle image scan across all pages.
  // Child documents have their own window. Keep large art out of the wrapper
  // unless the wrapper itself references it or creates images dynamically.
  const map = frames > 0 && !/\b(?:Image|__agentAssetMap)\b|<img\b|\.src\s*=/i.test(rawHtml)
    ? Object.fromEntries(Object.entries(dynamicAssetMap).filter(([, uri]) => uri.length <= 683_000))
    : dynamicAssetMap;
  const assetMapScript =
    Object.keys(map).length > 0
      ? `<script>window.__agentAssetMap = ${escapeInlineScriptEnd(JSON.stringify(map))};</script>\n`
      : '';
  const headInjection = `${assetMapScript}${PREVIEW_TELEMETRY_SNIPPET}`;
  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInjection}`);
  } else {
    html = `${headInjection}\n${html}`;
  }

  return {
    entryPath: normalizedEntry,
    bundledHtml: html,
    inlinedAssets,
    missingAssets,
    syntaxErrors,
    byteLength: Buffer.byteLength(html, 'utf8'),
  };
}

const PROBE_LIMIT = 2 * 1024 * 1024;
const ZIP_LIMIT = 64 * 1024 * 1024;
const PREVIEW_TEXT_LIMIT = 200_000;
const IMAGE_EXTENSIONS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico']);

export function inspectDeliverableAsset(
  gw: ToolGateway,
  workspaceRoot: string,
  relPath: string,
  readGrant: ToolGatewayContext,
): DeliverableAssetPreview {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const abs = assertPathWithinRoot(workspaceRoot, normalized);
  if (!existsSync(abs)) {
    throw new Error(`ASSET_NOT_FOUND:${normalized}`);
  }
  const st = statSync(abs);
  const ext = extname(normalized).toLowerCase();
  const buf = gw.readWorkspaceBytes(readGrant, normalized, st.size <= PROBE_LIMIT ? st.size : 2048);
  const fmt = inspectBinaryFormat(buf, normalized);

  if (IMAGE_EXTENSIONS.has(ext) && st.size <= PROBE_LIMIT) {
    const mimeType = getMimeTypeForAsset(normalized);
    return {
      path: normalized,
      kind: 'image',
      byteLength: st.size,
      detectedFormat: fmt.format,
      mimeType,
      dimensions: fmt.dimensions,
      dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
    };
  }
  if (fmt.format === 'binary' || ['pdf', 'wasm', 'elf', 'pe', 'glb', 'sqlite', 'zip'].includes(fmt.format)) {
    return {
      path: normalized,
      kind: 'binary',
      byteLength: st.size,
      detectedFormat: fmt.format,
      text: `${fmt.detail ?? fmt.format.toUpperCase()} (${st.size} bytes)`,
    };
  }
  // UTF-8 uses at most three bytes per UTF-16 code unit. Include one extra
  // character so the truncation indicator is correct even for multibyte text.
  const text = (buf.length === st.size
    ? buf
    : gw.readWorkspaceBytes(readGrant, normalized, PREVIEW_TEXT_LIMIT * 3 + 4)).toString('utf8');
  return {
    path: normalized,
    kind: fmt.format === 'markdown' ? 'markdown' : 'code',
    byteLength: st.size,
    detectedFormat: fmt.format,
    text: text.slice(0, PREVIEW_TEXT_LIMIT),
    truncated: text.length > PREVIEW_TEXT_LIMIT,
  };
}

export interface VerifyDeliverableOptions {
  profile?: VerificationProfileKind;
  entryPath?: string;
  buildCommand?: string;
  lintCommand?: string;
  testCommand?: string;
  runTests?: boolean;
  assertions?: BrowserVerifyAssertion[];
  artifactChecks?: ArtifactVerifyCheck[];
  cliChecks?: CliVerifyCheck[];
  serviceCheck?: ServiceVerifyCheck;
  emulatorCheck?: EmulatorVerifyCheck;
  captureScreenshot?: boolean;
  timeoutMs?: number;
}

function runSandboxedShellCommand(
  gw: ToolGateway,
  writeGrant: ToolGatewayContext,
  effectiveMode: ExecutionMode,
  command: string,
  extra?: { stdin?: string; timeoutMs?: number },
): CommandVerifyResult {
  if (effectiveMode !== 'TRUSTED_HOST_EXECUTION') {
    return {
      command,
      status: 'SKIPPED',
      stdout: '',
      stderr: '',
      reason: 'RESTRICTED_MODE',
    };
  }
  const shellBin = process.platform === 'win32' ? 'cmd.exe' : 'sh';
  const shellArgs = process.platform === 'win32' ? ['/c', command] : ['-c', command];
  const started = Date.now();
  try {
    const res = gw.runCommandWithTelemetry(writeGrant, shellBin, shellArgs, extra);
    return {
      command,
      status: 'PASS',
      exitCode: 0,
      stdout: res.stdout.slice(0, 6000),
      stderr: '',
      durationMs: Date.now() - started,
      backend: res.backend,
    };
  } catch (err) {
    const e = err as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string; message?: string };
    const stdout = typeof e.stdout === 'string' ? e.stdout : e.stdout ? e.stdout.toString('utf8') : '';
    const stderrRaw = typeof e.stderr === 'string' ? e.stderr : e.stderr ? e.stderr.toString('utf8') : '';
    return {
      command,
      status: 'FAIL',
      exitCode: typeof e.status === 'number' ? e.status : 1,
      stdout: stdout.slice(0, 6000),
      stderr: (stderrRaw || e.message || 'Command failed').slice(0, 4000),
      durationMs: Date.now() - started,
    };
  }
}

function runArtifactCheck(
  gw: ToolGateway,
  readGrant: ToolGatewayContext,
  workspaceRoot: string,
  check: ArtifactVerifyCheck,
): ArtifactVerifyResult {
  const label = check.label?.trim() || check.path;
  const normalized = check.path.replace(/\\/g, '/').replace(/^\/+/, '');
  const results: Array<{ label: string; passed: boolean; detail?: string }> = [];
  const expectExists = check.expectExists !== false;

  let abs: string;
  try {
    abs = assertPathWithinRoot(workspaceRoot, normalized);
  } catch (err) {
    return {
      label,
      path: normalized,
      status: 'FAIL',
      exists: false,
      assertionResults: [{ label: 'Path containment', passed: false, detail: err instanceof Error ? err.message : 'PATH_INVALID' }],
    };
  }

  const exists = existsSync(abs);
  if (expectExists && !exists) {
    results.push({ label: 'Exists', passed: false, detail: `Missing: ${normalized}` });
    return { label, path: normalized, status: 'FAIL', exists, assertionResults: results };
  }
  if (!expectExists) {
    results.push({ label: 'Absent', passed: !exists, detail: exists ? 'File unexpectedly exists' : 'Not present' });
    return { label, path: normalized, status: !exists ? 'PASS' : 'FAIL', exists, assertionResults: results };
  }

  const st = statSync(abs);
  const byteLength = st.size;
  if (typeof check.minBytes === 'number') {
    results.push({
      label: `minBytes >= ${check.minBytes}`,
      passed: byteLength >= check.minBytes,
      detail: `${byteLength} bytes`,
    });
  }
  if (typeof check.maxBytes === 'number') {
    results.push({
      label: `maxBytes <= ${check.maxBytes}`,
      passed: byteLength <= check.maxBytes,
      detail: `${byteLength} bytes`,
    });
  }

  const needsZip = check.expectFormat === 'zip' || check.expectArchiveContainsPe || Boolean(check.expectArchiveEntries?.length);
  const readCap = needsZip && byteLength <= ZIP_LIMIT ? ZIP_LIMIT : PROBE_LIMIT;
  const buf = gw.readWorkspaceBytes(readGrant, normalized, readCap);
  const fullText = () => buf.length === byteLength ? buf.toString('utf8') : gw.readWorkspaceFile(readGrant, normalized);
  const info = inspectBinaryFormat(buf, normalized);
  let archiveEntriesCount: number | undefined;
  let embeddedPeDetails: string[] | undefined;

  if (check.expectFormat) {
    if (check.expectFormat === 'json') {
      try {
        JSON.parse(fullText());
        results.push({ label: 'Format json', passed: true, detail: 'Valid JSON' });
      } catch (err) {
        results.push({ label: 'Format json', passed: false, detail: err instanceof Error ? err.message : 'Invalid JSON' });
      }
    } else if (check.expectFormat === 'svg' || check.expectFormat === 'xml') {
      const wf = checkXmlOrSvgWellFormed(fullText(), check.expectFormat === 'svg');
      results.push({ label: `Format ${check.expectFormat}`, passed: wf.valid, detail: wf.valid ? 'Well-formed' : wf.reason });
    } else if (check.expectFormat === 'markdown') {
      results.push({
        label: 'Format markdown',
        passed: /\.md$|\.markdown$/i.test(normalized) || info.format === 'text',
        detail: info.format,
      });
    } else if (check.expectFormat === 'text') {
      results.push({ label: 'Format text', passed: info.format === 'text' || info.format === 'json' || info.format === 'markdown' || info.format === 'svg' || info.format === 'xml', detail: info.format });
    } else {
      results.push({
        label: `Format ${check.expectFormat}`,
        passed: info.format === check.expectFormat,
        detail: info.detail ?? info.format,
      });
    }
  }

  // Zero-dependency ZIP archive & embedded PE inspection (works in RESTRICTED mode)
  if (needsZip) {
    try {
      if (byteLength > ZIP_LIMIT) throw new Error('ZIP exceeds 64 MiB verification limit');
      if (buf.length !== byteLength) throw new Error('ZIP size changed during verification');
      const entries = inspectZipArchive(buf);
      archiveEntriesCount = entries.length;
      if (check.expectArchiveEntries && check.expectArchiveEntries.length > 0) {
        const names = new Set(entries.map((e) => e.name.replace(/\\/g, '/')));
        for (const reqName of check.expectArchiveEntries) {
          const cleanReq = reqName.replace(/\\/g, '/');
          const found = names.has(cleanReq) || [...names].some((n) => n.endsWith(`/${cleanReq}`));
          results.push({
            label: `Archive contains "${reqName}"`,
            passed: found,
            detail: found ? 'Present in archive' : `Missing from ${entries.length} entries`,
          });
        }
      }
      if (check.expectArchiveContainsPe) {
        const peDetails: string[] = [];
        for (const ent of entries) {
          if (!/\.(?:exe|dll)$/i.test(ent.name)) continue;
          const prefix = extractZipEntryPrefix(buf, ent, 4096);
          if (!prefix) continue;
          const fmt = inspectBinaryFormat(prefix, ent.name);
          if (fmt.format === 'pe') {
            peDetails.push(`${ent.name}: ${fmt.detail ?? 'PE executable'}`);
          }
        }
        embeddedPeDetails = peDetails;
        results.push({
          label: 'Archive contains valid PE binary',
          passed: peDetails.length > 0,
          detail: peDetails.length > 0 ? peDetails.join('; ') : 'No valid PE header found in archive',
        });
      }
    } catch (err) {
      results.push({
        label: 'ZIP inspection',
        passed: false,
        detail: err instanceof Error ? err.message : 'ZIP parse error',
      });
    }
  }

  const needsText =
    check.expectContains !== undefined ||
    check.expectRegex !== undefined ||
    (check.expectJsonPaths && check.expectJsonPaths.length > 0) ||
    check.checkRelativeLinks;
  let text: string | null = null;
  if (needsText) {
    text = byteLength <= 1024 * 1024 ? fullText() : null;
    if (text === null) {
      results.push({ label: 'Text readable', passed: false, detail: 'File exceeds 1MB text limit or unreadable' });
    }
  }

  if (text !== null) {
    if (check.expectContains !== undefined) {
      results.push({
        label: `Contains "${check.expectContains.slice(0, 40)}"`,
        passed: text.includes(check.expectContains),
        detail: text.includes(check.expectContains) ? 'Matched' : 'Substring not found',
      });
    }
    if (check.expectRegex !== undefined) {
      try {
        const re = new RegExp(check.expectRegex);
        results.push({
          label: `Regex /${check.expectRegex.slice(0, 40)}/`,
          passed: re.test(text),
          detail: re.test(text) ? 'Matched' : 'No match',
        });
      } catch (err) {
        results.push({ label: 'Regex valid', passed: false, detail: err instanceof Error ? err.message : 'Invalid regex' });
      }
    }
    if (check.expectJsonPaths && check.expectJsonPaths.length > 0) {
      try {
        const parsed = JSON.parse(text);
        for (const jp of check.expectJsonPaths) {
          const ev = evaluateJsonPath(parsed, jp.path);
          const checkExists = jp.exists !== undefined ? ev.exists === jp.exists : ev.exists;
          const checkEq = jp.equals !== undefined ? JSON.stringify(ev.value) === JSON.stringify(jp.equals) : true;
          const passed = checkExists && checkEq;
          results.push({
            label: `JSONPath ${jp.path}`,
            passed,
            detail: passed ? `value=${JSON.stringify(ev.value)}` : `exists=${ev.exists}, value=${JSON.stringify(ev.value)}`,
          });
        }
      } catch (err) {
        results.push({ label: 'JSON parse', passed: false, detail: err instanceof Error ? err.message : 'Invalid JSON' });
      }
    }
    if (check.checkRelativeLinks) {
      const { broken, incomplete } = /\.html?$/i.test(normalized)
        ? checkHtmlLinks(gw, readGrant, normalized, text)
        : { broken: checkMarkdownRelativeLinks(workspaceRoot, normalized, text), incomplete: false };
      results.push({
        label: 'Relative links',
        passed: !incomplete && broken.length === 0,
        detail: incomplete ? 'Static document link check incomplete'
          : broken.length === 0 ? 'Checked local targets exist' : `Broken: ${broken.map((b) => b.target).join(', ')}`,
      });
    }
  }

  if (results.length === 0) {
    results.push({ label: 'Exists', passed: true, detail: `${byteLength} bytes (${info.format})` });
  }

  return {
    label,
    path: normalized,
    status: results.every((r) => r.passed) ? 'PASS' : 'FAIL',
    exists,
    byteLength,
    detectedFormat: info.format,
    ...(info.dimensions ? { dimensions: info.dimensions } : {}),
    ...(archiveEntriesCount !== undefined ? { archiveEntriesCount } : {}),
    ...(embeddedPeDetails && embeddedPeDetails.length > 0 ? { embeddedPeDetails } : {}),
    assertionResults: results,
  };
}

function runCliCheck(
  gw: ToolGateway,
  writeGrant: ToolGatewayContext,
  workspaceRoot: string,
  effectiveMode: ExecutionMode,
  check: CliVerifyCheck,
): CliVerifyResult {
  const label = check.label?.trim() || check.command.slice(0, 60);
  if (effectiveMode !== 'TRUSTED_HOST_EXECUTION') {
    return {
      label,
      command: check.command,
      status: 'SKIPPED',
      stdout: '',
      stderr: '',
      assertionResults: [],
      reason: 'RESTRICTED_MODE',
    };
  }
  const cmdRes = runSandboxedShellCommand(gw, writeGrant, effectiveMode, check.command, {
    stdin: check.stdin,
    timeoutMs: check.timeoutMs ?? 15_000,
  });
  const assertions: Array<{ label: string; passed: boolean; detail?: string }> = [];
  const expectedExit = check.expectExitCode ?? 0;
  assertions.push({
    label: `exitCode === ${expectedExit}`,
    passed: cmdRes.exitCode === expectedExit,
    detail: `actual=${cmdRes.exitCode}`,
  });

  if (check.expectStdoutContains !== undefined) {
    const ok = cmdRes.stdout.includes(check.expectStdoutContains);
    assertions.push({
      label: `stdout contains "${check.expectStdoutContains.slice(0, 40)}"`,
      passed: ok,
      detail: ok ? 'Matched' : 'Not found in stdout',
    });
  }
  if (check.expectStdoutRegex !== undefined) {
    try {
      const ok = new RegExp(check.expectStdoutRegex).test(cmdRes.stdout);
      assertions.push({
        label: `stdout regex /${check.expectStdoutRegex.slice(0, 40)}/`,
        passed: ok,
        detail: ok ? 'Matched' : 'No match',
      });
    } catch (err) {
      assertions.push({ label: 'stdout regex valid', passed: false, detail: err instanceof Error ? err.message : 'Invalid regex' });
    }
  }
  if (check.expectStderrContains !== undefined) {
    const ok = cmdRes.stderr.includes(check.expectStderrContains);
    assertions.push({
      label: `stderr contains "${check.expectStderrContains.slice(0, 40)}"`,
      passed: ok,
      detail: ok ? 'Matched' : 'Not found in stderr',
    });
  }
  if (check.expectStderrEmpty) {
    const ok = cmdRes.stderr.trim().length === 0;
    assertions.push({ label: 'stderr empty', passed: ok, detail: ok ? 'Empty' : `stderr length=${cmdRes.stderr.trim().length}` });
  }
  if (check.expectJsonStdout || (check.expectJsonPaths && check.expectJsonPaths.length > 0)) {
    try {
      const parsed = JSON.parse(cmdRes.stdout.trim());
      if (check.expectJsonStdout) {
        assertions.push({ label: 'stdout valid JSON', passed: true, detail: 'Parsed JSON' });
      }
      for (const jp of check.expectJsonPaths ?? []) {
        const ev = evaluateJsonPath(parsed, jp.path);
        const checkExists = jp.exists !== undefined ? ev.exists === jp.exists : ev.exists;
        const checkEq = jp.equals !== undefined ? JSON.stringify(ev.value) === JSON.stringify(jp.equals) : true;
        const passed = checkExists && checkEq;
        assertions.push({
          label: `stdout JSONPath ${jp.path}`,
          passed,
          detail: passed ? `value=${JSON.stringify(ev.value)}` : `exists=${ev.exists}, value=${JSON.stringify(ev.value)}`,
        });
      }
    } catch (err) {
      assertions.push({ label: 'stdout valid JSON', passed: false, detail: err instanceof Error ? err.message : 'Invalid JSON' });
    }
  }
  for (const relCreated of check.expectFilesCreated ?? []) {
    try {
      const abs = assertPathWithinRoot(workspaceRoot, relCreated);
      const ok = existsSync(abs);
      assertions.push({ label: `File created: ${relCreated}`, passed: ok, detail: ok ? 'Exists' : 'Missing' });
    } catch {
      assertions.push({ label: `File created: ${relCreated}`, passed: false, detail: 'Invalid path' });
    }
  }

  return {
    label,
    command: check.command,
    status: assertions.every((a) => a.passed) ? 'PASS' : 'FAIL',
    exitCode: cmdRes.exitCode,
    stdout: cmdRes.stdout,
    stderr: cmdRes.stderr,
    durationMs: cmdRes.durationMs,
    backend: cmdRes.backend,
    assertionResults: assertions,
  };
}

const SERVICE_RESULT_MARKER = '__AGENT_SVC_RESULT__:';
const SERVICE_HARNESS_JS = `
const fs = require('node:fs');
const net = require('node:net');
const { spawn } = require('node:child_process');
function evalPath(obj, p) {
  const parts = String(p || '').replace(/^\\$\\.?/, '').split('.').flatMap(s => s.split(/\\[(\\d+)\\]/).filter(Boolean));
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return { exists: false, value: undefined };
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return { exists: false, value: undefined };
      cur = cur[idx];
    } else if (typeof cur === 'object') {
      if (!(part in cur)) return { exists: false, value: undefined };
      cur = cur[part];
    } else {
      return { exists: false, value: undefined };
    }
  }
  return { exists: true, value: cur };
}
function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}
async function main() {
  const cfg = JSON.parse(fs.readFileSync(0, 'utf8'));
  const port = await getFreePort();
  const env = Object.assign({}, process.env, { HOST: '127.0.0.1', PORT: String(port) });
  if (cfg.portEnvVar) env[cfg.portEnvVar] = String(port);
  let stderr = '';
  const child = spawn(cfg.startCommand, {
    shell: true,
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.stderr.on('data', d => { if (stderr.length < 4000) stderr += d.toString('utf8'); });
  let ready = false;
  const requestResults = [];
  const started = Date.now();
  try {
    const readyUrl = 'http://127.0.0.1:' + port + (cfg.readyPath || '/');
    const deadline = Date.now() + (cfg.readyTimeoutMs || 8000);
    while (Date.now() < deadline) {
      if (child.exitCode !== null) break;
      try {
        await fetch(readyUrl, { method: 'GET' });
        ready = true;
        break;
      } catch (_e) {
        await new Promise(r => setTimeout(r, 120));
      }
    }
    if (ready) {
      for (const req of cfg.requests || []) {
        const method = String(req.method || 'GET').toUpperCase();
        const reqPath = req.path || '/';
        const lbl = req.label || (method + ' ' + reqPath);
        try {
          const resp = await fetch('http://127.0.0.1:' + port + reqPath, {
            method,
            headers: req.headers,
            body: method !== 'GET' && method !== 'HEAD' ? req.body : undefined,
          });
          const bodyText = await resp.text();
          const expectedStatus = typeof req.expectStatus === 'number' ? req.expectStatus : 200;
          const issues = [];
          if (resp.status !== expectedStatus) issues.push('status ' + resp.status + ' != ' + expectedStatus);
          if (req.expectBodyContains !== undefined && !bodyText.includes(req.expectBodyContains)) {
            issues.push('body missing "' + req.expectBodyContains + '"');
          }
          if (req.expectHeaders && typeof req.expectHeaders === 'object') {
            for (const [k, v] of Object.entries(req.expectHeaders)) {
              const got = resp.headers.get(k);
              if (got === null || !got.toLowerCase().includes(String(v).toLowerCase())) {
                issues.push('header ' + k + '=' + String(got));
              }
            }
          }
          if (Array.isArray(req.expectJsonPaths) && req.expectJsonPaths.length > 0) {
            let parsed;
            try { parsed = JSON.parse(bodyText); } catch (je) { issues.push('invalid JSON body'); }
            if (parsed !== undefined) {
              for (const jp of req.expectJsonPaths) {
                const ev = evalPath(parsed, jp.path);
                const exOk = jp.exists !== undefined ? ev.exists === jp.exists : ev.exists;
                const eqOk = jp.equals !== undefined ? JSON.stringify(ev.value) === JSON.stringify(jp.equals) : true;
                if (!exOk || !eqOk) issues.push('JSONPath ' + jp.path + ' got ' + JSON.stringify(ev.value));
              }
            }
          }
          requestResults.push({
            label: lbl,
            method,
            path: reqPath,
            statusCode: resp.status,
            passed: issues.length === 0,
            detail: issues.length === 0 ? 'HTTP ' + resp.status + ' OK' : issues.join('; '),
          });
        } catch (err) {
          requestResults.push({
            label: lbl,
            method,
            path: reqPath,
            passed: false,
            detail: err && err.message ? err.message : String(err),
          });
        }
      }
    }
  } finally {
    const killGroup = (sig) => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch (_e) {}
    };
    killGroup('SIGTERM');
    await new Promise(r => setTimeout(r, 80));
    killGroup('SIGKILL');
    try { child.stderr.destroy(); } catch (_e) {}
  }
  const out = { ready, durationMs: Date.now() - started, serverStderr: stderr, requestResults };
  process.stdout.write('${SERVICE_RESULT_MARKER}' + JSON.stringify(out) + '\\n', () => process.exit(0));
}
main().catch(err => {
  process.stdout.write('${SERVICE_RESULT_MARKER}' + JSON.stringify({ ready: false, serverStderr: String(err && err.message || err), requestResults: [] }) + '\\n', () => process.exit(0));
});
`;

function runServiceCheck(
  gw: ToolGateway,
  writeGrant: ToolGatewayContext,
  effectiveMode: ExecutionMode,
  check: ServiceVerifyCheck,
): ServiceVerifyResult {
  const label = check.label?.trim() || check.startCommand.slice(0, 60);
  if (effectiveMode !== 'TRUSTED_HOST_EXECUTION') {
    return {
      label,
      startCommand: check.startCommand,
      status: 'SKIPPED',
      ready: false,
      requestResults: [],
      reason: 'RESTRICTED_MODE',
    };
  }
  const cfgPayload = JSON.stringify({
    startCommand: check.startCommand,
    readyPath: check.readyPath ?? '/',
    readyTimeoutMs: Math.max(1000, Math.min(20_000, check.readyTimeoutMs ?? 8000)),
    portEnvVar: check.portEnvVar,
    requests: check.requests ?? [],
  });
  const timeoutMs = Math.max(4000, Math.min(45_000, check.timeoutMs ?? 20_000));
  const started = Date.now();
  try {
    const res =
      process.platform === 'linux'
        ? gw.runCommandWithTelemetry(
            writeGrant,
            'sh',
            ['-c', 'ip link set lo up 2>/dev/null || ifconfig lo up 2>/dev/null || true; exec node -e "$1"', '--', SERVICE_HARNESS_JS],
            { stdin: cfgPayload, timeoutMs },
          )
        : gw.runCommandWithTelemetry(writeGrant, 'node', ['-e', SERVICE_HARNESS_JS], {
            stdin: cfgPayload,
            timeoutMs,
          });
    const markerIdx = res.stdout.lastIndexOf(SERVICE_RESULT_MARKER);
    if (markerIdx < 0) {
      return {
        label,
        startCommand: check.startCommand,
        status: 'FAIL',
        ready: false,
        durationMs: Date.now() - started,
        backend: res.backend,
        serverStderr: res.stdout.slice(0, 1000),
        requestResults: [],
        reason: 'SERVICE_HARNESS_NO_RESULT',
      };
    }
    const parsed = JSON.parse(res.stdout.slice(markerIdx + SERVICE_RESULT_MARKER.length).trim()) as {
      ready: boolean;
      durationMs?: number;
      serverStderr?: string;
      requestResults: ServiceVerifyResult['requestResults'];
    };
    const allPassed = parsed.ready && parsed.requestResults.every((r) => r.passed);
    return {
      label,
      startCommand: check.startCommand,
      status: allPassed ? 'PASS' : 'FAIL',
      ready: parsed.ready,
      durationMs: parsed.durationMs ?? Date.now() - started,
      backend: res.backend,
      ...(parsed.serverStderr ? { serverStderr: parsed.serverStderr } : {}),
      requestResults: parsed.requestResults,
      ...(!parsed.ready ? { reason: 'SERVER_NOT_READY' } : {}),
    };
  } catch (err) {
    return {
      label,
      startCommand: check.startCommand,
      status: 'FAIL',
      ready: false,
      durationMs: Date.now() - started,
      serverStderr: err instanceof Error ? err.message : String(err),
      requestResults: [],
      reason: 'SERVICE_CHECK_ERROR',
    };
  }
}

function runEmulatorCheck(
  writeGrant: ToolGatewayContext,
  effectiveMode: ExecutionMode,
  check: EmulatorVerifyCheck,
): EmulatorVerifyResult {
  const label = check.label?.trim() || `QEMU ${check.arch}`;
  if (effectiveMode !== 'TRUSTED_HOST_EXECUTION') {
    return {
      label,
      arch: check.arch,
      status: 'SKIPPED',
      serialOutput: '',
      assertionResults: [],
      reason: 'RESTRICTED_MODE',
    };
  }
  const caps = detectEmulatorCapabilities();
  const archSpec = caps.architectures.find((a) => a.arch === check.arch);
  if (!archSpec?.available) {
    return {
      label,
      arch: check.arch,
      status: 'UNAVAILABLE',
      serialOutput: '',
      assertionResults: [],
      reason: `QEMU_BINARY_NOT_INSTALLED:qemu-system-${check.arch}`,
    };
  }
  const started = Date.now();
  try {
    const res = runFirmwareInQemuSandbox(writeGrant, {
      arch: check.arch,
      accel: check.accel,
      machine: check.machine,
      memoryMb: check.memoryMb,
      kernelPath: check.kernelPath,
      biosOrFirmwarePath: check.biosOrFirmwarePath,
      initrdPath: check.initrdPath,
      drivePath: check.drivePath,
      appendArgs: check.appendArgs,
      timeoutMs: check.timeoutMs ?? 15_000,
    });
    const serial = res.stdout.slice(0, 8000);
    const assertions: Array<{ label: string; passed: boolean; detail?: string }> = [];
    for (const needle of check.expectSerialContains ?? []) {
      const ok = serial.includes(needle);
      assertions.push({ label: `serial contains "${needle}"`, passed: ok, detail: ok ? 'Matched' : 'Not found' });
    }
    for (const bad of check.forbidSerialContains ?? []) {
      const ok = !serial.includes(bad);
      assertions.push({ label: `serial forbids "${bad}"`, passed: ok, detail: ok ? 'Absent' : `Found "${bad}"` });
    }
    return {
      label,
      arch: res.arch,
      accel: res.accel,
      status: assertions.every((a) => a.passed) ? 'PASS' : 'FAIL',
      serialOutput: serial,
      durationMs: Date.now() - started,
      backend: res.backend,
      assertionResults: assertions,
    };
  } catch (err) {
    return {
      label,
      arch: check.arch,
      status: 'FAIL',
      serialOutput: '',
      durationMs: Date.now() - started,
      assertionResults: [],
      reason: err instanceof Error ? err.message : 'QEMU_RUN_ERROR',
    };
  }
}

export async function verifyDeliverable(
  gw: ToolGateway,
  workspaceRoot: string,
  options: VerifyDeliverableOptions,
  ctx: {
    effectiveMode: ExecutionMode;
    readGrant: ToolGatewayContext;
    writeGrant: ToolGatewayContext;
    now: number;
    hostBrowserVerify?: HostBrowserVerifyFn;
  },
): Promise<DeliverableVerificationResult> {
  const discovery = discoverDeliverables(workspaceRoot);
  const explicit = options.entryPath?.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  const hasGodot = discovery.targets.some(t => t.language === 'godot');
  let profile = options.profile ?? discovery.primaryProfile;
  if (explicit && isGodotProject(explicit)) profile = 'desktop-gui';
  if (explicit && hasGodot && profile === 'desktop-gui' && /\.html?$/i.test(explicit)) profile = 'web';
  const nativeDefault = !explicit && hasGodot && profile === 'desktop-gui';
  const entryPath = explicit || (nativeDefault ? discovery.suggestedVerificationEntry : discovery.suggestedEntry);
  const verifyId = `ver-${ctx.now}-${Math.random().toString(36).slice(2, 6)}`;

  let entryExists = false;
  let bundle: DeliverableBundleResult | undefined;
  let missingAssets: string[] = [];
  let syntaxErrors: Array<{ file: string; message: string }> = [];
  let checkedFilesCount: number | undefined;
  let brokenLinks: Array<{ file: string; target: string }> | undefined;
  let detectedFormats: string[] | undefined;
  let incompleteReason: string | undefined;
  let godot: GodotSourceEvidence | undefined;

  const isHtmlEntry = Boolean(entryPath && /\.html?$/i.test(entryPath));

  if (nativeDefault && !entryPath) {
    incompleteReason = 'GODOT_PROJECT_SELECTION_REQUIRED';
  } else if (entryPath && isGodotProject(entryPath)) {
    godot = inspectGodotSource(gw, ctx.readGrant, entryPath);
    entryExists = !!godot.projectSha256 || godot.reason === 'GODOT_PROJECT_TOO_LARGE';
    checkedFilesCount = Number(!!godot.projectSha256) + Number(!!godot.mainSceneSha256);
    incompleteReason = godot.reason ?? 'GODOT_RUNTIME_NOT_VERIFIED';
  } else if (entryPath && isHtmlEntry) {
    try {
      const absEntry = assertPathWithinRoot(workspaceRoot, entryPath);
      if (existsSync(absEntry) && statSync(absEntry).isFile()) {
        entryExists = true;
        const preview = bundleWithSource(gw, workspaceRoot, entryPath, ctx.readGrant);
        bundle = preview.bundle;
        missingAssets = bundle.missingAssets;
        syntaxErrors = bundle.syntaxErrors;
        const links = checkHtmlLinks(gw, ctx.readGrant, entryPath, preview.source);
        brokenLinks = links.broken;
        if (links.incomplete) incompleteReason = 'HTML_LINK_CHECK_INCOMPLETE';
      }
    } catch (err) {
      syntaxErrors.push({
        file: entryPath,
        message: err instanceof Error ? err.message : 'ENTRY_READ_ERROR',
      });
    }
  } else {
    // Non-HTML bounded static scan (zero execution; works in RESTRICTED and TRUSTED)
    if (entryPath) {
      try {
        entryExists = statSync(assertPathWithinRoot(workspaceRoot, entryPath)).isFile();
      } catch {
        entryExists = false;
      }
    }
    const scanFiles: string[] = [];
    const SKIP_DIRS = new Set(['.git', 'node_modules', '.agent-idea', 'target', '__pycache__', '.venv']);
    const walkScan = (dir: string) => {
      if (!existsSync(dir) || scanFiles.length >= 60) return;
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        if (scanFiles.length >= 60) break;
        if (SKIP_DIRS.has(ent.name)) continue;
        const full = join(dir, ent.name);
        if (ent.isDirectory()) walkScan(full);
        else if (ent.isFile()) scanFiles.push(full.slice(workspaceRoot.length + 1).replace(/\\/g, '/'));
      }
    };
    walkScan(workspaceRoot);
    checkedFilesCount = 0;
    if (!entryPath) entryExists = scanFiles.length > 0;
    const fmtSet = new Set<string>();
    const links: Array<{ file: string; target: string }> = [];

    for (const rel of scanFiles) {
      const abs = join(workspaceRoot, rel);
      const ext = extname(rel).toLowerCase();
      try {
        const st = statSync(abs);
        if (st.size > 512_000) continue;
        const rawBuf = gw.readWorkspaceBytes(ctx.readGrant, rel, 512_000);
        checkedFilesCount++;
        fmtSet.add(inspectBinaryFormat(rawBuf, rel).format);

        if (ext === '.json' || ext === '.ipynb') {
          try {
            const parsed = JSON.parse(rawBuf.toString('utf8')) as { cells?: unknown };
            if (ext === '.ipynb' && !Array.isArray(parsed.cells)) {
              syntaxErrors.push({ file: rel, message: 'Notebook missing cells[] array' });
            }
          } catch (err) {
            syntaxErrors.push({ file: rel, message: err instanceof Error ? err.message : 'Invalid JSON' });
          }
        } else if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
          const syn = checkJsSyntax(rawBuf.toString('utf8'), rel, ext === '.mjs');
          if (syn) syntaxErrors.push(syn);
        } else if (ext === '.svg') {
          const wf = checkXmlOrSvgWellFormed(rawBuf.toString('utf8'), true);
          if (!wf.valid) syntaxErrors.push({ file: rel, message: wf.reason ?? 'Invalid SVG' });
        } else if (ext === '.md' || ext === '.markdown') {
          links.push(...checkMarkdownRelativeLinks(workspaceRoot, rel, rawBuf.toString('utf8')));
        }
      } catch {
        // Best-effort bounded static scan
      }
    }
    brokenLinks = links;
    detectedFormats = [...fmtSet].sort();
    if (profile === 'docs-assets' && !entryPath && !options.artifactChecks?.length &&
        !options.cliChecks?.length && !options.serviceCheck && !options.emulatorCheck &&
        !options.buildCommand && !options.testCommand && !options.lintCommand && checkedFilesCount === 0) {
      incompleteReason = entryExists ? 'NO_FILES_INSPECTED' : 'NO_DELIVERABLE_FILES';
    }
  }

  // Zero-execution artifact checks (always run regardless of executionMode)
  const artifactResults = options.artifactChecks?.map((c) => runArtifactCheck(gw, ctx.readGrant, workspaceRoot, c));

  // Optional build / lint commands
  const buildRun = options.buildCommand?.trim()
    ? runSandboxedShellCommand(gw, ctx.writeGrant, ctx.effectiveMode, options.buildCommand.trim(), {
        timeoutMs: options.timeoutMs ?? 45_000,
      })
    : undefined;
  const lintRun = options.lintCommand?.trim()
    ? runSandboxedShellCommand(gw, ctx.writeGrant, ctx.effectiveMode, options.lintCommand.trim(), {
        timeoutMs: options.timeoutMs ?? 30_000,
      })
    : undefined;

  // Test suite run (preserves default suggestedTestCommand behavior)
  let testRun: CommandVerifyResult | undefined;
  const command = options.testCommand?.trim() || (nativeDefault || godot ? undefined : discovery.suggestedTestCommand);
  if (options.runTests !== false && command) {
    testRun = runSandboxedShellCommand(gw, ctx.writeGrant, ctx.effectiveMode, command, {
      timeoutMs: options.timeoutMs ?? 45_000,
    });
  }

  // CLI behavioral checks
  const cliResults = options.cliChecks?.map((c) =>
    runCliCheck(gw, ctx.writeGrant, workspaceRoot, ctx.effectiveMode, c),
  );

  // Ephemeral in-sandbox HTTP service contract check
  const serviceResult = options.serviceCheck
    ? runServiceCheck(gw, ctx.writeGrant, ctx.effectiveMode, options.serviceCheck)
    : undefined;

  // QEMU firmware/OS check
  const emulatorResult = options.emulatorCheck
    ? runEmulatorCheck(ctx.writeGrant, ctx.effectiveMode, options.emulatorCheck)
    : undefined;

  let browserRun: HostBrowserVerifyResult | undefined;
  let screenshotPath: string | undefined;
  let screenshotDataUrl: string | undefined;

  const asyncFixture = bundle && /<html\b[^>]*\sdata-agent-verify\s*=/i.test(bundle.bundledHtml);
  if (asyncFixture && !ctx.hostBrowserVerify) {
    browserRun = {
      status: 'UNAVAILABLE',
      consoleErrors: [],
      pageErrors: [],
      assertionResults: [],
      reason: 'Asynchronous fixture requires a browser host',
    };
  }
  if (bundle && ctx.hostBrowserVerify) {
    try {
      browserRun = await ctx.hostBrowserVerify({
        html: bundle.bundledHtml,
        assertions: options.assertions ?? [],
        captureScreenshot: options.captureScreenshot !== false,
        timeoutMs: options.timeoutMs ?? (asyncFixture ? 30_000 : 12_000),
      });
      if (browserRun.screenshotBase64) {
        const relPng = `.agent-idea/docs/previews/preview-${ctx.now}.png`;
        try {
          const absPng = assertPathWithinRoot(workspaceRoot, relPng);
          mkdirSync(dirname(absPng), { recursive: true });
          writeFileSync(absPng, Buffer.from(browserRun.screenshotBase64, 'base64'));
          screenshotPath = relPng;
        } catch {
          // Best-effort save
        }
        screenshotDataUrl = `data:image/png;base64,${browserRun.screenshotBase64}`;
      }
    } catch (err) {
      browserRun = {
        status: 'UNAVAILABLE',
        consoleErrors: [],
        pageErrors: [],
        assertionResults: [],
        reason: err instanceof Error ? err.message : 'BROWSER_VERIFY_ERROR',
      };
    }
  }

  const hasFailure =
    godot?.sourceStatus === 'INVALID' ||
    incompleteReason === 'NO_DELIVERABLE_FILES' ||
    (entryPath !== undefined && !entryExists) ||
    missingAssets.length > 0 ||
    syntaxErrors.length > 0 ||
    (brokenLinks?.length ?? 0) > 0 ||
    buildRun?.status === 'FAIL' ||
    lintRun?.status === 'FAIL' ||
    testRun?.status === 'FAIL' ||
    browserRun?.status === 'FAIL' ||
    Boolean(artifactResults?.some((a) => a.status === 'FAIL')) ||
    Boolean(cliResults?.some((c) => c.status === 'FAIL')) ||
    serviceResult?.status === 'FAIL' ||
    emulatorResult?.status === 'FAIL';

  const hasWarning =
    Boolean(incompleteReason) ||
    buildRun?.status === 'SKIPPED' ||
    lintRun?.status === 'SKIPPED' ||
    testRun?.status === 'SKIPPED' ||
    browserRun?.status === 'UNAVAILABLE' ||
    Boolean(cliResults?.some((c) => c.status === 'SKIPPED')) ||
    serviceResult?.status === 'SKIPPED' ||
    emulatorResult?.status === 'SKIPPED' ||
    emulatorResult?.status === 'UNAVAILABLE';

  const overallStatus: DeliverableVerificationResult['overallStatus'] = hasFailure
    ? 'FAIL'
    : hasWarning
      ? 'WARN'
      : 'PASS';

  const reportDocPath = `.agent-idea/docs/previews/verify-${ctx.now}.json`;
  const result: DeliverableVerificationResult = {
    id: verifyId,
    entryPath,
    profile,
    overallStatus,
    staticChecks: {
      entryExists,
      missingAssets,
      syntaxErrors,
      inlinedAssetsCount: bundle?.inlinedAssets.length ?? 0,
      ...(checkedFilesCount !== undefined ? { checkedFilesCount } : {}),
      ...(brokenLinks ? { brokenLinks } : {}),
      ...(incompleteReason ? { incompleteReason } : {}),
      ...(godot ? { godot } : {}),
      ...(detectedFormats ? { detectedFormats } : {}),
    },
    ...(buildRun ? { buildRun } : {}),
    ...(lintRun ? { lintRun } : {}),
    ...(testRun ? { testRun } : {}),
    ...(artifactResults && artifactResults.length > 0 ? { artifactResults } : {}),
    ...(cliResults && cliResults.length > 0 ? { cliResults } : {}),
    ...(serviceResult ? { serviceResult } : {}),
    ...(emulatorResult ? { emulatorResult } : {}),
    ...(browserRun
      ? {
          browserRun: {
            ...browserRun,
            // Avoid duplicating large raw base64 inside persisted JSON
            screenshotBase64: undefined,
          },
        }
      : {}),
    ...(screenshotPath ? { screenshotPath } : {}),
    ...(screenshotDataUrl ? { screenshotDataUrl } : {}),
    reportDocPath,
    verifiedAt: ctx.now,
  };

  try {
    const absReport = assertPathWithinRoot(workspaceRoot, reportDocPath);
    mkdirSync(dirname(absReport), { recursive: true });
    writeFileSync(
      absReport,
      JSON.stringify({ ...result, screenshotDataUrl: undefined }, null, 2),
      'utf8',
    );
  } catch {
    // Best-effort persistence
  }

  return result;
}

export function resolvePreviewRoot(workspaceRoot: string, relPath: string): string {
  return resolve(assertPathWithinRoot(workspaceRoot, relPath));
}
