import { fork, type ChildProcess } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Supervises apps/backend as an independent Node.js LTS child process over private inherited IPC.
 * Electron main never loads SQLite or model API keys into renderer.
 */
export class BackendSupervisor {
  private child: ChildProcess | null = null;
  private pending = new Map<string, { resolve: (res: unknown) => void; reject: (err: Error) => void }>();
  private eventListeners = new Set<(ev: unknown) => void>();

  constructor(private readonly backendEntryPath: string, private readonly dataDir: string) {}

  onEvent(listener: (ev: unknown) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  start(): void {
    if (this.child) return;
    // Spawn independent Node.js LTS child process (ABI 115), never Electron's own binary (ABI 132)
    const nodeExec =
      process.env.AGENT_IDEA_NODE_PATH ??
      (existsSync('/usr/bin/node') ? '/usr/bin/node' : 'node');

    this.child = fork(this.backendEntryPath, [], {
      execPath: nodeExec,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        ...process.env,
        AGENT_IDEA_DATA_DIR: this.dataDir,
      },
    });

    this.child.on('message', (msg: { id?: string; kind?: string }) => {
      if (msg?.kind === 'RUNTIME_EVENT') {
        for (const listener of this.eventListeners) {
          listener(msg);
        }
        return;
      }
      if (msg?.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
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

  request(payload: { id: string; type: string; [k: string]: unknown }): Promise<unknown> {
    if (!this.child) {
      this.start();
    }
    return new Promise((resolve, reject) => {
      this.pending.set(payload.id, { resolve, reject });
      this.child!.send(payload);
    });
  }

  stop(): void {
    if (this.child) {
      this.child.kill('SIGTERM');
      this.child = null;
    }
  }
}

// Electron main entry point when launched under Electron runtime
export async function bootstrapElectronMain(): Promise<void> {
  const electron = await import('electron');
  const { app, BrowserWindow, dialog, ipcMain, safeStorage } = electron;
  const here = dirname(fileURLToPath(import.meta.url));
  const backendCli = join(here, '../../backend/dist/cli.js');
  const userDataDir = app.getPath('userData');
  mkdirSync(userDataDir, { recursive: true });
  const secretFile = join(userDataDir, 'openai-key.enc');
  const localSecretFile = join(userDataDir, 'openai-key.local.enc');
  const supervisor = new BackendSupervisor(backendCli, join(userDataDir, 'runtime-data'));

  const canEncrypt = (): boolean => safeStorage.isEncryptionAvailable();

  const deriveLocalKey = (): Buffer => {
    const salt = `agent-idea:${hostname()}:${userInfo().username}:${userDataDir}`;
    return scryptSync(salt, 'agent-idea-local-secret-v1', 32);
  };

  const encryptLocal = (plaintext: string): Buffer => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deriveLocalKey(), iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, enc]);
  };

  const decryptLocal = (buf: Buffer): string | null => {
    if (buf.length < 28) return null;
    try {
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = createDecipheriv('aes-256-gcm', deriveLocalKey(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  };

  const loadStoredKey = (): string | null => {
    if (canEncrypt() && existsSync(secretFile)) {
      try {
        return safeStorage.decryptString(readFileSync(secretFile));
      } catch {
        // Fall through to local encrypted fallback
      }
    }
    if (existsSync(localSecretFile)) {
      return decryptLocal(readFileSync(localSecretFile));
    }
    return null;
  };

  await app.whenReady();
  supervisor.start();

  // Hydrate backend from OS safeStorage on launch without exposing key to renderer
  const storedKey = loadStoredKey();
  if (storedKey) {
    await supervisor.request({
      id: `hydrate-${Date.now()}`,
      type: 'SET_OPENAI_API_KEY',
      apiKey: storedKey,
    });
  }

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
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:selectFile', async () => {
    const res = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle(
    'runtime:command',
    async (_event, req: { id: string; type: string; apiKey?: string; [k: string]: unknown }) => {
      if (req.type === 'SET_OPENAI_API_KEY' && typeof req.apiKey === 'string') {
        let storageKind: 'safeStorage' | 'local-encrypted' = 'local-encrypted';
        if (canEncrypt()) {
          writeFileSync(secretFile, safeStorage.encryptString(req.apiKey));
          storageKind = 'safeStorage';
        } else {
          writeFileSync(localSecretFile, encryptLocal(req.apiKey));
          try {
            chmodSync(localSecretFile, 0o600);
          } catch {
            // Optional on Windows
          }
        }
        const res = (await supervisor.request(req)) as { ok: boolean; data?: Record<string, unknown> };
        if (res.ok && res.data) {
          res.data.storageKind = storageKind;
        }
        return res;
      }
      if (req.type === 'CLEAR_OPENAI_API_KEY') {
        if (existsSync(secretFile)) rmSync(secretFile, { force: true });
        if (existsSync(localSecretFile)) rmSync(localSecretFile, { force: true });
      }
      return supervisor.request(req);
    },
  );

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
    const dispatchToRenderer = (action: string, payload?: unknown): Promise<unknown> =>
      new Promise((resolve) => {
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
            const parsed = JSON.parse(body || '{}') as { action?: string; payload?: unknown };
            if (!parsed.action) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'MISSING_ACTION' }));
              return;
            }
            void dispatchToRenderer(parsed.action, parsed.payload).then((r) => res.end(JSON.stringify(r)));
          } catch (err) {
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
