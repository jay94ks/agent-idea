import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';
import vm from 'node:vm';
import {
  type ExecutionMode,
  type ToolGateway,
  type ToolGatewayContext,
  assertPathWithinRoot,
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
  kind: 'html' | 'actions' | 'metrics' | 'deliverable-preview';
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

export interface DeliverableDiscoveryResult {
  entries: string[];
  testFiles: string[];
  packageScripts: Record<string, string>;
  suggestedEntry?: string;
  suggestedTestCommand?: string;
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
  overallStatus: 'PASS' | 'WARN' | 'FAIL';
  staticChecks: {
    entryExists: boolean;
    missingAssets: string[];
    syntaxErrors: Array<{ file: string; message: string }>;
    inlinedAssetsCount: number;
  };
  testRun?: {
    command: string;
    status: 'PASS' | 'FAIL' | 'SKIPPED';
    exitCode?: number;
    stdout: string;
    stderr: string;
    backend?: string;
    reason?: string;
  };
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

export function discoverDeliverables(workspaceRoot: string): DeliverableDiscoveryResult {
  const files: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir) || files.length >= 300) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= 300) break;
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.agent-idea') continue;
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
    .filter((f) => /\.(?:test|spec)\.(?:m?js|ts)$/i.test(f))
    .sort();

  const packageScripts: Record<string, string> = {};
  const pkgPath = join(workspaceRoot, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, unknown> };
      if (pkg.scripts && typeof pkg.scripts === 'object') {
        for (const [k, v] of Object.entries(pkg.scripts)) {
          if (typeof v === 'string') packageScripts[k] = v;
        }
      }
    } catch {
      // Ignore malformed package.json
    }
  }

  let suggestedTestCommand: string | undefined;
  if (packageScripts.test && !/no test specified/i.test(packageScripts.test)) {
    suggestedTestCommand = 'npm test';
  } else {
    const preferredTest = testFiles.find((t) => !t.includes('baseline')) ?? testFiles[0];
    if (preferredTest) {
      suggestedTestCommand = `node ${preferredTest}`;
    }
  }

  return {
    entries: htmlEntries,
    testFiles,
    packageScripts,
    suggestedEntry: htmlEntries[0],
    suggestedTestCommand,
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
  const normalizedEntry = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  // Enforces path containment and blocks .git / .agent-idea escapes
  assertPathWithinRoot(workspaceRoot, normalizedEntry);
  const rawHtml = gw.readWorkspaceFile(readGrant, normalizedEntry);

  const inlinedAssets: string[] = [];
  const missingAssets: string[] = [];
  const syntaxErrors: Array<{ file: string; message: string }> = [];

  const recordAsset = (rel: string) => {
    if (!inlinedAssets.includes(rel)) inlinedAssets.push(rel);
  };
  const recordMissing = (rel: string) => {
    if (!missingAssets.includes(rel)) missingAssets.push(rel);
  };

  let html = rawHtml;

  // 1. Inline relative local stylesheets: <link ... rel="stylesheet" ... href="...">
  html = html.replace(/<link\b([^>]*?)>/gi, (full, attrs: string) => {
    if (!/\brel\s*=\s*["']?stylesheet["']?/i.test(attrs)) return full;
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) return full;
    const href = hrefMatch[1]!;
    if (isExternalOrSpecialUrl(href)) return full;
    const relAsset = resolveLocalAssetPath(normalizedEntry, href);
    try {
      const css = gw.readWorkspaceFile(readGrant, relAsset);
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
      const absAsset = assertPathWithinRoot(workspaceRoot, relAsset);
      if (!existsSync(absAsset)) {
        recordMissing(relAsset);
        return full;
      }
      const mime = getMimeTypeForAsset(relAsset);
      const buf = readFileSync(absAsset);
      recordAsset(relAsset);
      const dataUri = `data:${mime};base64,${buf.toString('base64')}`;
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

  // 4. Build dynamic asset data-URI map for JS-swapped images (e.g. explorer-luna.svg) & inject preview telemetry
  const dynamicAssetMap: Record<string, string> = {};
  const IMAGE_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico']);
  let mappedCount = 0;
  const collectAssets = (dir: string) => {
    if (!existsSync(dir) || mappedCount >= 30) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (mappedCount >= 30) break;
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.agent-idea') continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        collectAssets(full);
      } else if (IMAGE_EXTS.has(extname(ent.name).toLowerCase())) {
        try {
          const buf = readFileSync(full);
          if (buf.length <= 512_000) {
            const rel = full.slice(workspaceRoot.length + 1).replace(/\\/g, '/');
            const mime = getMimeTypeForAsset(rel);
            dynamicAssetMap[rel] = `data:${mime};base64,${buf.toString('base64')}`;
            recordAsset(rel);
            mappedCount += 1;
          }
        } catch {
          // Best-effort asset map
        }
      }
    }
  };
  collectAssets(workspaceRoot);
  const assetMapScript =
    Object.keys(dynamicAssetMap).length > 0
      ? `<script>window.__agentAssetMap = ${JSON.stringify(dynamicAssetMap)};</script>\n`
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

export interface VerifyDeliverableOptions {
  entryPath?: string;
  testCommand?: string;
  runTests?: boolean;
  assertions?: BrowserVerifyAssertion[];
  captureScreenshot?: boolean;
  timeoutMs?: number;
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
  const entryPath = options.entryPath?.trim()
    ? options.entryPath.trim().replace(/\\/g, '/').replace(/^\/+/, '')
    : discovery.suggestedEntry;
  const verifyId = `ver-${ctx.now}-${Math.random().toString(36).slice(2, 6)}`;

  let entryExists = false;
  let bundle: DeliverableBundleResult | undefined;
  let missingAssets: string[] = [];
  let syntaxErrors: Array<{ file: string; message: string }> = [];

  if (entryPath) {
    try {
      const absEntry = assertPathWithinRoot(workspaceRoot, entryPath);
      if (existsSync(absEntry)) {
        entryExists = true;
        bundle = buildSelfContainedPreviewBundle(gw, workspaceRoot, entryPath, ctx.readGrant);
        missingAssets = bundle.missingAssets;
        syntaxErrors = bundle.syntaxErrors;
      }
    } catch (err) {
      syntaxErrors.push({
        file: entryPath,
        message: err instanceof Error ? err.message : 'ENTRY_READ_ERROR',
      });
    }
  }

  let testRun: DeliverableVerificationResult['testRun'];
  const command = options.testCommand?.trim() || discovery.suggestedTestCommand;
  if (options.runTests !== false && command) {
    if (ctx.effectiveMode !== 'TRUSTED_HOST_EXECUTION') {
      testRun = {
        command,
        status: 'SKIPPED',
        stdout: '',
        stderr: '',
        reason: 'RESTRICTED_MODE',
      };
    } else {
      const shellBin = process.platform === 'win32' ? 'cmd.exe' : 'sh';
      const shellArgs = process.platform === 'win32' ? ['/c', command] : ['-c', command];
      try {
        const res = gw.runCommandWithTelemetry(ctx.writeGrant, shellBin, shellArgs);
        testRun = {
          command,
          status: 'PASS',
          exitCode: 0,
          stdout: res.stdout.slice(0, 6000),
          stderr: '',
          backend: res.backend,
        };
      } catch (err) {
        const e = err as { status?: number; stdout?: Buffer | string; stderr?: Buffer | string; message?: string };
        const stdout = typeof e.stdout === 'string' ? e.stdout : e.stdout ? e.stdout.toString('utf8') : '';
        const stderrRaw = typeof e.stderr === 'string' ? e.stderr : e.stderr ? e.stderr.toString('utf8') : '';
        testRun = {
          command,
          status: 'FAIL',
          exitCode: typeof e.status === 'number' ? e.status : 1,
          stdout: stdout.slice(0, 6000),
          stderr: (stderrRaw || e.message || 'Command failed').slice(0, 4000),
        };
      }
    }
  }

  let browserRun: HostBrowserVerifyResult | undefined;
  let screenshotPath: string | undefined;
  let screenshotDataUrl: string | undefined;

  if (bundle && ctx.hostBrowserVerify) {
    try {
      browserRun = await ctx.hostBrowserVerify({
        html: bundle.bundledHtml,
        assertions: options.assertions ?? [],
        captureScreenshot: options.captureScreenshot !== false,
        timeoutMs: options.timeoutMs ?? 12_000,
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
    (entryPath !== undefined && !entryExists) ||
    missingAssets.length > 0 ||
    syntaxErrors.length > 0 ||
    testRun?.status === 'FAIL' ||
    browserRun?.status === 'FAIL';

  const hasWarning =
    testRun?.status === 'SKIPPED' || browserRun?.status === 'UNAVAILABLE';

  const overallStatus: DeliverableVerificationResult['overallStatus'] = hasFailure
    ? 'FAIL'
    : hasWarning
      ? 'WARN'
      : 'PASS';

  const reportDocPath = `.agent-idea/docs/previews/verify-${ctx.now}.json`;
  const result: DeliverableVerificationResult = {
    id: verifyId,
    entryPath,
    overallStatus,
    staticChecks: {
      entryExists,
      missingAssets,
      syntaxErrors,
      inlinedAssetsCount: bundle?.inlinedAssets.length ?? 0,
    },
    ...(testRun ? { testRun } : {}),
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
