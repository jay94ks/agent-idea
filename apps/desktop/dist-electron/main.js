import { fork } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname, tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
async function verifyHtmlInSandboxedWindow(electron, payload) {
    const { BrowserWindow, session } = electron;
    const html = typeof payload.html === 'string' ? payload.html : '';
    if (!html) {
        return {
            status: 'FAIL',
            consoleErrors: ['Empty HTML bundle'],
            pageErrors: [],
            assertionResults: [],
            durationMs: 0,
        };
    }
    const startedAt = Date.now();
    const asyncFixture = /<html\b[^>]*\sdata-agent-verify\s*=/i.test(html);
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const tmpHtmlPath = join(tmpdir(), `agent-idea-verify-${nonce}.html`);
    const partition = `verify-${nonce}`;
    const verifySession = session.fromPartition(partition, { cache: false });
    verifySession.webRequest.onBeforeRequest((details, callback) => {
        const url = details.url.toLowerCase();
        const allowed = url.startsWith('file://') ||
            url.startsWith('data:') ||
            url.startsWith('blob:') ||
            url.startsWith('about:');
        callback({ cancel: !allowed });
    });
    const consoleErrors = [];
    const pageErrors = [];
    let win = null;
    let deadline;
    try {
        writeFileSync(tmpHtmlPath, html, 'utf8');
        win = new BrowserWindow({
            show: false,
            width: 1024,
            height: 720,
            webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                backgroundThrottling: !asyncFixture,
                partition,
            },
        });
        win.webContents.on('console-message', (_ev, level, message) => {
            if (level >= 3) {
                consoleErrors.push(String(message).slice(0, 400));
            }
        });
        win.webContents.on('render-process-gone', (_ev, details) => {
            pageErrors.push(`Renderer crashed: ${details.reason}`);
        });
        win.webContents.on('did-fail-load', (_ev, errorCode, errorDescription) => {
            pageErrors.push(`Load failed (${errorCode}): ${errorDescription}`);
        });
        const timeoutMs = Math.max(2000, Math.min(asyncFixture ? 90_000 : 30_000, Number(payload.timeoutMs ?? 12_000)));
        const timeout = new Promise((_, reject) => {
            deadline = setTimeout(() => reject(new Error(`VERIFY_TIMEOUT_${timeoutMs}MS`)), timeoutMs);
        });
        await Promise.race([win.loadFile(tmpHtmlPath), timeout]);
        // A fixture can finish well after load. Only its readiness is delegated
        // to the page. Browser errors and assertions are still checked below.
        if (asyncFixture) {
            const status = await Promise.race([
                win.webContents.executeJavaScript(`new Promise(resolve => {
          const root = document.documentElement;
          const check = () => {
            const value = root.getAttribute('data-agent-verify');
            if (value === 'pending') return;
            observer.disconnect();
            resolve(value);
          };
          const observer = new MutationObserver(check);
          observer.observe(root, { attributeFilter: ['data-agent-verify'] });
          check();
        })`),
                timeout,
            ]);
            if (status !== 'pass')
                pageErrors.push('Asynchronous fixture did not pass');
        }
        else {
            await new Promise((r) => setTimeout(r, 350));
        }
        const assertions = Array.isArray(payload.assertions) ? payload.assertions : [];
        const evalResult = (await Promise.race([win.webContents.executeJavaScript(`(() => {
        const body = document.body;
        const visibleElements = body
          ? Array.from(body.querySelectorAll('*')).filter((el) => {
              const rect = el.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0;
            }).length
          : 0;
        const canvasCount = document.querySelectorAll('canvas').length;
        const svgCount = document.querySelectorAll('svg').length;
        const brokenImages = Array.from(document.querySelectorAll('img'))
          .filter((img) => !img.complete || img.naturalWidth === 0)
          .map((img) => img.getAttribute('src') || img.alt || 'img');
        const textPreview = (body ? body.innerText || '' : '').replace(/\\s+/g, ' ').trim().slice(0, 400);
        const captured = Array.isArray(window.__agentVerifyErrors) ? window.__agentVerifyErrors.slice(0, 20) : [];
        const assertions = ${JSON.stringify(assertions)};
        const assertionResults = assertions.map((a, idx) => {
          const label = a.label || a.selector || ('Assertion ' + (idx + 1));
          try {
            if (!a.selector) {
              if (a.expectText) {
                const bodyText = body ? (body.innerText || '') : '';
                const ok = bodyText.includes(a.expectText);
                return { label, passed: ok, detail: ok ? 'Text found' : ('Missing text: ' + a.expectText) };
              }
              return { label, passed: visibleElements > 0, detail: 'visibleElements=' + visibleElements };
            }
            const el = document.querySelector(a.selector);
            if (a.expectExists !== false && !el) {
              return { label, passed: false, detail: 'Selector not found: ' + a.selector };
            }
            if (a.expectExists === false) {
              return { label, passed: !el, detail: el ? 'Unexpectedly exists' : 'Absent as expected' };
            }
            if (a.click && el && typeof el.click === 'function') {
              el.click();
            }
            if (a.expectText && el) {
              const text = (el.textContent || '');
              const ok = text.includes(a.expectText);
              return { label, passed: ok, detail: ok ? 'Text matched' : ('Got: ' + text.slice(0, 120)) };
            }
            return { label, passed: true, detail: el ? ('Matched <' + el.tagName.toLowerCase() + '>') : 'OK' };
          } catch (err) {
            return { label, passed: false, detail: String(err) };
          }
        });
        return {
          title: document.title || '',
          visibleElements,
          canvasCount,
          svgCount,
          brokenImages,
          textPreview,
          capturedErrors: captured,
          assertionResults,
        };
      })()`, true), timeout]));
        for (const err of evalResult.capturedErrors) {
            if (!consoleErrors.includes(err))
                pageErrors.push(err);
        }
        for (const broken of evalResult.brokenImages ?? []) {
            pageErrors.push(`Broken image failed to load: ${broken}`);
        }
        let screenshotBase64;
        if (payload.captureScreenshot !== false && !win.isDestroyed()) {
            const img = await win.webContents.capturePage();
            screenshotBase64 = img.toPNG().toString('base64');
        }
        const failedAssertion = evalResult.assertionResults.some((a) => !a.passed);
        const status = consoleErrors.length > 0 || pageErrors.length > 0 || failedAssertion ? 'FAIL' : 'PASS';
        return {
            status,
            title: evalResult.title,
            visibleElements: evalResult.visibleElements,
            canvasCount: evalResult.canvasCount,
            svgCount: evalResult.svgCount,
            textPreview: evalResult.textPreview,
            consoleErrors,
            pageErrors,
            assertionResults: evalResult.assertionResults,
            screenshotBase64,
            durationMs: Date.now() - startedAt,
        };
    }
    catch (err) {
        return {
            status: 'FAIL',
            consoleErrors,
            pageErrors: [...pageErrors, err instanceof Error ? err.message : String(err)],
            assertionResults: [],
            durationMs: Date.now() - startedAt,
        };
    }
    finally {
        clearTimeout(deadline);
        try {
            if (win && !win.isDestroyed())
                win.destroy();
        }
        catch {
            // Ignore destroy error
        }
        try {
            if (existsSync(tmpHtmlPath))
                rmSync(tmpHtmlPath, { force: true });
        }
        catch {
            // Ignore cleanup error
        }
    }
}
/**
 * Supervises apps/backend as an independent Node.js LTS child process over private inherited IPC.
 * Electron main never loads SQLite or model API keys into renderer.
 */
export class BackendSupervisor {
    backendEntryPath;
    dataDir;
    child = null;
    pending = new Map();
    eventListeners = new Set();
    hostRpcHandler = null;
    constructor(backendEntryPath, dataDir) {
        this.backendEntryPath = backendEntryPath;
        this.dataDir = dataDir;
    }
    setHostRpcHandler(handler) {
        this.hostRpcHandler = handler;
    }
    onEvent(listener) {
        this.eventListeners.add(listener);
        return () => this.eventListeners.delete(listener);
    }
    start() {
        if (this.child)
            return;
        // Spawn independent Node.js LTS child process (ABI 115), never Electron's own binary (ABI 132)
        const nodeExec = process.env.AGENT_IDEA_NODE_PATH ??
            (existsSync('/usr/bin/node') ? '/usr/bin/node' : 'node');
        this.child = fork(this.backendEntryPath, [], {
            execPath: nodeExec,
            stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
            env: {
                ...process.env,
                AGENT_IDEA_DATA_DIR: this.dataDir,
            },
        });
        this.child.on('message', (msg) => {
            if (msg?.kind === 'HOST_RPC_REQUEST' && msg.rpcId && msg.method) {
                const handler = this.hostRpcHandler;
                if (!handler) {
                    this.child?.send({
                        kind: 'HOST_RPC_RESPONSE',
                        rpcId: msg.rpcId,
                        ok: false,
                        error: 'HOST_RPC_NOT_CONFIGURED',
                    });
                    return;
                }
                void handler(msg.method, msg.payload)
                    .then((data) => {
                    this.child?.send({ kind: 'HOST_RPC_RESPONSE', rpcId: msg.rpcId, ok: true, data });
                })
                    .catch((err) => {
                    this.child?.send({
                        kind: 'HOST_RPC_RESPONSE',
                        rpcId: msg.rpcId,
                        ok: false,
                        error: err instanceof Error ? err.message : 'HOST_RPC_ERROR',
                    });
                });
                return;
            }
            if (msg?.kind === 'RUNTIME_EVENT') {
                for (const listener of this.eventListeners) {
                    listener(msg);
                }
                return;
            }
            if (msg?.id && this.pending.has(msg.id)) {
                const p = this.pending.get(msg.id);
                this.pending.delete(msg.id);
                p.resolve(msg);
            }
        });
        this.child.on('exit', () => {
            this.child = null;
            for (const p of this.pending.values()) {
                p.reject(new Error('BACKEND_EXITED'));
            }
            this.pending.clear();
        });
    }
    request(payload) {
        if (!this.child) {
            this.start();
        }
        return new Promise((resolve, reject) => {
            // Renderer events and polling can generate identical millisecond IDs.
            const transportId = randomUUID();
            this.pending.set(transportId, {
                resolve: res => resolve({ ...res, id: payload.id }),
                reject,
            });
            const fail = (error) => {
                if (this.pending.delete(transportId))
                    reject(error);
            };
            try {
                this.child.send({ ...payload, id: transportId }, (err) => { if (err)
                    fail(err); });
            }
            catch (err) {
                fail(err);
            }
        });
    }
    stop() {
        if (this.child) {
            this.child.kill('SIGTERM');
            this.child = null;
        }
    }
}
const providerKeys = ['openai', 'anthropic', 'xai'];
// Only Electron main sees stored credentials. The renderer receives availability and storage status.
export function createProviderKeyBridge(userDataDir, safeStorage, request) {
    const canEncrypt = () => safeStorage.isEncryptionAvailable();
    const deriveLocalKey = () => {
        const salt = `agent-idea:${hostname()}:${userInfo().username}:${userDataDir}`;
        return scryptSync(salt, 'agent-idea-local-secret-v1', 32);
    };
    const encryptLocal = (plaintext) => {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', deriveLocalKey(), iv);
        const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();
        return Buffer.concat([iv, tag, enc]);
    };
    const decryptLocal = (buf) => {
        if (buf.length < 28)
            return null;
        try {
            const iv = buf.subarray(0, 12);
            const tag = buf.subarray(12, 28);
            const enc = buf.subarray(28);
            const decipher = createDecipheriv('aes-256-gcm', deriveLocalKey(), iv);
            decipher.setAuthTag(tag);
            return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
        }
        catch {
            return null;
        }
    };
    function files(provider) {
        return {
            secure: join(userDataDir, `${provider}-key.enc`),
            local: join(userDataDir, `${provider}-key.local.enc`),
        };
    }
    function load(provider) {
        const { secure, local } = files(provider);
        if (canEncrypt() && existsSync(secure)) {
            try {
                return safeStorage.decryptString(readFileSync(secure));
            }
            catch {
                // Existing local fallback may still be available after an OS keyring change.
            }
        }
        return existsSync(local) ? decryptLocal(readFileSync(local)) : null;
    }
    async function hydrate() {
        for (const provider of providerKeys) {
            try {
                const apiKey = load(provider);
                if (apiKey)
                    await request({
                        id: `hydrate-${provider}-${randomUUID()}`, type: `SET_${provider.toUpperCase()}_API_KEY`, apiKey,
                    });
            }
            catch {
                // An unavailable credential must not prevent startup or hide the other provider.
                console.warn(`Failed to restore ${provider} credentials`);
            }
        }
    }
    async function command(req) {
        if (!req || typeof req.type !== 'string' || req.type === 'REFERENCE_ATTACH') {
            return { id: req?.id, ok: false, error: 'REFERENCE_DENIED' };
        }
        const provider = providerKeys.find(p => req.type === `SET_${p.toUpperCase()}_API_KEY` || req.type === `CLEAR_${p.toUpperCase()}_API_KEY`);
        if (!provider)
            return request(req);
        const { secure, local } = files(provider);
        if (req.type.startsWith('CLEAR_')) {
            const result = await request(req);
            if (result.ok) {
                rmSync(secure, { force: true });
                rmSync(local, { force: true });
            }
            return result;
        }
        const apiKey = typeof req.apiKey === 'string' ? req.apiKey.trim() : '';
        if (!apiKey)
            return { id: req.id, ok: false, error: 'EMPTY_API_KEY' };
        const secureStore = canEncrypt();
        const dest = secureStore ? secure : local;
        const tmp = `${dest}.${randomUUID()}.tmp`;
        const encrypted = secureStore ? safeStorage.encryptString(apiKey) : encryptLocal(apiKey);
        // Prepare a private sibling file. A rejected key leaves the previous credential intact.
        writeFileSync(tmp, encrypted, { mode: 0o600, flag: 'wx' });
        try {
            const result = await request({ ...req, apiKey });
            if (result.ok) {
                renameSync(tmp, dest);
                rmSync(secureStore ? local : secure, { force: true });
                if (result.data)
                    result.data.storageKind = secureStore ? 'safeStorage' : 'local-encrypted';
            }
            return result;
        }
        finally {
            rmSync(tmp, { force: true });
        }
    }
    return { hydrate, command };
}
// Electron main entry point when launched under Electron runtime
export async function bootstrapElectronMain() {
    const electron = await import('electron');
    const { app, BrowserWindow, dialog, ipcMain, safeStorage } = electron;
    if (process.platform === 'linux') {
        app.commandLine.appendSwitch('enable-unsafe-swiftshader');
        app.commandLine.appendSwitch('ignore-gpu-blocklist');
    }
    const here = dirname(fileURLToPath(import.meta.url));
    const backendCli = join(here, '../../backend/dist/cli.js');
    const userDataDir = app.getPath('userData');
    mkdirSync(userDataDir, { recursive: true });
    const supervisor = new BackendSupervisor(backendCli, join(userDataDir, 'runtime-data'));
    const keys = createProviderKeyBridge(userDataDir, safeStorage, req => supervisor.request(req));
    await app.whenReady();
    supervisor.setHostRpcHandler(async (method, payload) => {
        if (method === 'BROWSER_VERIFY_BUNDLE') {
            return verifyHtmlInSandboxedWindow(electron, (payload ?? {}));
        }
        throw new Error(`UNKNOWN_HOST_RPC:${method}`);
    });
    supervisor.start();
    await keys.hydrate();
    const win = new BrowserWindow({
        width: 1280,
        height: 820,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            preload: join(here, 'preload.cjs'),
        },
    });
    ipcMain.handle('dialog:selectFolder', async () => {
        const res = await dialog.showOpenDialog(win, {
            properties: ['openDirectory', 'createDirectory'],
        });
        if (res.canceled || res.filePaths.length === 0)
            return null;
        return res.filePaths[0];
    });
    ipcMain.handle('dialog:selectFile', async () => {
        const res = await dialog.showOpenDialog(win, {
            properties: ['openFile'],
        });
        if (res.canceled || res.filePaths.length === 0)
            return null;
        return res.filePaths[0];
    });
    ipcMain.handle('runtime:command', async (_event, req) => {
        if (req?.type !== 'REFERENCE_PICK')
            return keys.command(req);
        const { id, projectId, alias } = req;
        if (typeof projectId !== 'string' || typeof alias !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(alias)) {
            return { id, ok: false, error: 'REFERENCE_DENIED' };
        }
        const result = await dialog.showOpenDialog(win, {
            title: 'Read-only reference · ' + projectId + ' / ' + alias, properties: ['openDirectory'],
        });
        if (result.canceled || !result.filePaths[0])
            return { id, ok: false, error: 'REFERENCE_CANCELLED' };
        return supervisor.request({ id, type: 'REFERENCE_ATTACH', projectId, alias, path: result.filePaths[0] });
    });
    await win.loadFile(join(here, '../dist/index.html'));
    const unsubEvents = supervisor.onEvent((ev) => {
        if (!win.isDestroyed()) {
            win.webContents.send('runtime:event', ev);
        }
    });
    win.on('closed', () => {
        unsubEvents();
    });
    // Opt-in loopback-only UI verification control server (disabled by default)
    if (process.env.AGENT_IDEA_UI_CONTROL === '1') {
        const port = Number(process.env.AGENT_IDEA_UI_CONTROL_PORT ?? 47890);
        const dispatchToRenderer = (action, payload) => new Promise((resolve) => {
            const requestId = `uic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const timer = setTimeout(() => {
                ipcMain.removeAllListeners(`ui-control:result:${requestId}`);
                resolve({ ok: false, error: 'UI_CONTROL_TIMEOUT' });
            }, 60_000);
            ipcMain.once(`ui-control:result:${requestId}`, (_ev, result) => {
                clearTimeout(timer);
                resolve(result);
            });
            win.webContents.send('ui-control:exec', { requestId, action, payload });
        });
        const controlServer = createServer((req, res) => {
            res.setHeader('Content-Type', 'application/json');
            if (req.method === 'GET' && req.url === '/health') {
                res.end(JSON.stringify({ ok: true, pid: process.pid }));
                return;
            }
            if (req.method === 'GET' && req.url === '/state') {
                void dispatchToRenderer('GET_STATE').then((r) => res.end(JSON.stringify(r)));
                return;
            }
            if (req.method === 'POST' && req.url === '/action') {
                let body = '';
                req.on('data', (chunk) => {
                    body += String(chunk);
                });
                req.on('end', () => {
                    try {
                        const parsed = JSON.parse(body || '{}');
                        if (!parsed.action) {
                            res.statusCode = 400;
                            res.end(JSON.stringify({ ok: false, error: 'MISSING_ACTION' }));
                            return;
                        }
                        void dispatchToRenderer(parsed.action, parsed.payload).then((r) => res.end(JSON.stringify(r)));
                    }
                    catch (err) {
                        res.statusCode = 400;
                        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'BAD_JSON' }));
                    }
                });
                return;
            }
            res.statusCode = 404;
            res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND' }));
        });
        controlServer.listen(port, '127.0.0.1');
        app.on('will-quit', () => {
            controlServer.close();
        });
    }
    app.on('window-all-closed', () => {
        supervisor.stop();
        app.quit();
    });
}
if (process.versions.electron) {
    void bootstrapElectronMain();
}
//# sourceMappingURL=main.js.map