import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { RealClock } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, RecoveryManager } from '@agent-idea/runtime';
import { ToolGateway } from '@agent-idea/workspace';
import {
  buildSelfContainedPreviewBundle,
  discoverDeliverables,
  normalizeInteractiveWidget,
  verifyDeliverable,
} from '../../apps/backend/src/deliverable-verifier.js';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { executeLiveToolCall } from '../../apps/backend/src/live-tool-runner.js';

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Interactive UI Widgets & Deliverable Preview/Verify Pipeline', () => {
  it('requires browser evidence for pending fixtures and honors explicit deadlines', async () => {
    const ws = makeTempDir('agent-idea-ready-');
    const gw = new ToolGateway();
    const grant = { role: 'reviewer', executionMode: 'RESTRICTED', workspaceRoot: ws, writable: false, fenceValid: true } as const;
    const ctx = { effectiveMode: 'RESTRICTED' as const, readGrant: grant, writeGrant: grant, now: 10 };
    const options = { entryPath: 'test.html', runTests: false };
    writeFileSync(join(ws, options.entryPath), '<html data-agent-verify="pending"><main>Test</main></html>');
    const unavailable = await verifyDeliverable(gw, ws, options, ctx);
    expect(unavailable.overallStatus).toBe('WARN');
    expect(unavailable.browserRun?.status).toBe('UNAVAILABLE');
    const hostBrowserVerify = vi.fn(async () => ({
      status: 'FAIL' as const, consoleErrors: [], pageErrors: ['fixture failed'], assertionResults: [],
    }));
    const host = { ...ctx, hostBrowserVerify };
    expect((await verifyDeliverable(gw, ws, options, host)).overallStatus).toBe('FAIL');
    expect(hostBrowserVerify).toHaveBeenLastCalledWith(expect.objectContaining({ timeoutMs: 30_000 }));
    await verifyDeliverable(gw, ws, { ...options, timeoutMs: 4000 }, host);
    expect(hostBrowserVerify).toHaveBeenLastCalledWith(expect.objectContaining({ timeoutMs: 4000 }));
    writeFileSync(join(ws, options.entryPath), '<html><main>Normal page</main></html>');
    await verifyDeliverable(gw, ws, options, host);
    expect(hostBrowserVerify).toHaveBeenLastCalledWith(expect.objectContaining({ timeoutMs: 12_000 }));
  });

  it('keeps explicitly linked images larger than the inspection probe intact', () => {
    const ws = makeTempDir('agent-idea-large-image-');
    const image = Buffer.alloc(2 * 1024 * 1024 + 1, 7);
    writeFileSync(join(ws, 'photo.png'), image);
    writeFileSync(join(ws, 'index.html'), '<img src="photo.png">');
    const bundle = buildSelfContainedPreviewBundle(new ToolGateway(), ws, 'index.html', {
      role: 'reviewer', executionMode: 'RESTRICTED', workspaceRoot: ws, writable: false, fenceValid: true,
    });
    expect(bundle.missingAssets).toEqual([]);
    expect(bundle.bundledHtml).toContain(image.toString('base64'));
  });

  it('bundles the miner acceptance frame with its production scripts and reads each portrait once', () => {
    const ws = join(process.cwd(), 'examples', 'miner');
    const gw = new ToolGateway();
    const bytes = vi.spyOn(gw, 'readWorkspaceBytes');
    const bundle = buildSelfContainedPreviewBundle(gw, ws, 'ms-v9-2-preview.html', {
      role: 'reviewer', executionMode: 'RESTRICTED', workspaceRoot: ws, writable: false, fenceValid: true,
    });
    expect(bundle.syntaxErrors).toEqual([]);
    expect(bundle.missingAssets).toEqual([]);
    expect(bundle.inlinedAssets).toEqual(expect.arrayContaining(['index.html', 'game.js', 'scene-3d.js', 'rover-3d.js', 'ui.js']));
    expect(bundle.bundledHtml).toContain('srcdoc="&lt;!doctype html&gt;');
    expect(bundle.bundledHtml).toContain('data-agent-verify="pending"');
    expect(bytes.mock.calls.filter(([, path]) => path === 'explorer-luna.svg')).toHaveLength(1);
    expect(bundle.inlinedAssets).not.toContain('assets/mio-v3.png');
    expect(bundle.inlinedAssets).not.toContain('explorer-mio.svg');
    expect(bytes.mock.calls.some(([, path]) => /mio/i.test(path))).toBe(false);
    for (const name of ['luna', 'ruins']) {
      const path = 'assets/' + name + '-v3.png';
      expect(bytes.mock.calls.filter(([, file]) => path === file)).toHaveLength(1);
      expect(bundle.bundledHtml).toContain('&quot;' + path + '&quot;:&quot;data:image/png;base64,');
    }
  });

  it('resolves CSS image references relative to the sheet and reports missing local files', () => {
    const ws = makeTempDir('agent-idea-style-');
    mkdirSync(join(ws, 'theme'));
    writeFileSync(join(ws, 'game.html'), '<link rel="stylesheet" href="theme/night.css">');
    writeFileSync(join(ws, 'sky.png'), 'sky');
    writeFileSync(join(ws, 'theme/night.css'), 'body{background:url("../sky.png?v=1")}header{background:url(missing.png)}');
    const bundle = buildSelfContainedPreviewBundle(new ToolGateway(), ws, 'game.html', {
      role: 'reviewer', executionMode: 'RESTRICTED', workspaceRoot: ws, writable: false, fenceValid: true,
    });
    expect(bundle.missingAssets).toEqual(['theme/missing.png']);
    expect(bundle.bundledHtml).toContain('url("data:image/png;base64,c2t5")');
  });

  it('preserves frame sandboxing, reports child errors and bounds recursion and traversal', () => {
    const ws = makeTempDir('agent-idea-frames-');
    const gw = new ToolGateway();
    mkdirSync(join(ws, 'sub'));
    writeFileSync(join(ws, 'a.html'), '<iframe sandbox="allow-scripts" src="sub/b.html"></iframe><iframe src="../outside.html"></iframe>');
    writeFileSync(join(ws, 'sub/b.html'), '<iframe src="../a.html"></iframe><script src="bad.js"></script><img src="lost.png">');
    writeFileSync(join(ws, 'sub/bad.js'), 'function broken( {');
    const bundle = buildSelfContainedPreviewBundle(gw, ws, 'a.html', {
      role: 'reviewer', executionMode: 'RESTRICTED', workspaceRoot: ws, writable: false, fenceValid: true,
    });
    expect(bundle.bundledHtml).toContain('<iframe sandbox="allow-scripts" srcdoc="');
    expect(bundle.bundledHtml).not.toContain('../outside.html');
    expect(bundle.missingAssets).toEqual(expect.arrayContaining(['a.html', 'sub/lost.png', '../outside.html']));
    expect(bundle.syntaxErrors[0]?.file).toBe('sub/bad.js');
  });

  it('discovers HTML entries & test files, inlines CSS/JS/SVG assets, detects missing assets & JS syntax errors, and blocks traversal', () => {
    const ws = makeTempDir('agent-idea-dlv-ws-');
    writeFileSync(join(ws, 'style.css'), 'body { color: teal; }', 'utf8');
    writeFileSync(join(ws, 'app.js'), 'window.READY = true;', 'utf8');
    writeFileSync(join(ws, 'hero.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>', 'utf8');
    writeFileSync(
      join(ws, 'index.html'),
      `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><img src="hero.svg"><img src="missing.png"><script src="app.js"></script><button id="play">Play</button></body></html>`,
      'utf8',
    );
    writeFileSync(join(ws, 'bad.js'), 'function broken( {', 'utf8');
    writeFileSync(join(ws, 'bad.html'), '<html><head></head><body><script src="bad.js"></script></body></html>', 'utf8');
    writeFileSync(join(ws, 'game.test.js'), 'console.log("ok");', 'utf8');

    const disc = discoverDeliverables(ws);
    expect(disc.suggestedEntry).toBe('index.html');
    expect(disc.testFiles).toContain('game.test.js');
    expect(disc.suggestedTestCommand).toBe('node game.test.js');

    const gw = new ToolGateway();
    const readGrant = {
      projectId: 'p1',
      role: 'reviewer' as const,
      executionMode: 'RESTRICTED' as const,
      workspaceRoot: ws,
      readOnlySkillRoots: [],
      writable: false,
      fenceValid: true,
    };

    const bundle = buildSelfContainedPreviewBundle(gw, ws, 'index.html', readGrant);
    expect(bundle.inlinedAssets).toEqual(expect.arrayContaining(['style.css', 'app.js', 'hero.svg']));
    expect(bundle.missingAssets).toEqual(['missing.png']);
    expect(bundle.syntaxErrors).toHaveLength(0);
    expect(bundle.bundledHtml).toContain('window.READY = true;');
    expect(bundle.bundledHtml).toContain('data:image/svg+xml;base64,');
    expect(bundle.bundledHtml).toContain('__agentAssetMap');
    expect(bundle.bundledHtml).toContain('hero.svg');
    expect(bundle.bundledHtml).toContain('__agentPreviewLog');

    const badBundle = buildSelfContainedPreviewBundle(gw, ws, 'bad.html', readGrant);
    expect(badBundle.syntaxErrors.length).toBeGreaterThanOrEqual(1);
    expect(badBundle.syntaxErrors[0]?.file).toBe('bad.js');

    expect(() => buildSelfContainedPreviewBundle(gw, ws, '../secret.html', readGrant)).toThrow();
  });

  it('respects RESTRICTED mode for tests, runs tests in TRUSTED_HOST_EXECUTION, persists browser screenshot, and exposes live tools', async () => {
    const ws = makeTempDir('agent-idea-ver-ws-');
    const dbDir = makeTempDir('agent-idea-ver-db-');
    writeFileSync(
      join(ws, 'index.html'),
      '<!doctype html><html><head></head><body><h1>Demo</h1><button id="go">Go</button></body></html>',
      'utf8',
    );
    writeFileSync(
      join(ws, 'game.test.js'),
      'console.log("TESTS_PASSED_OK");',
      'utf8',
    );

    const gw = new ToolGateway();
    const baseGrant = {
      projectId: 'p-ver',
      role: 'reviewer' as const,
      executionMode: 'RESTRICTED' as const,
      workspaceRoot: ws,
      readOnlySkillRoots: [],
      writable: false,
      fenceValid: true,
    };

    // RESTRICTED skips shell test command and marks overall WARN
    const restrictedRes = await verifyDeliverable(gw, ws, { entryPath: 'index.html' }, {
      effectiveMode: 'RESTRICTED',
      readGrant: baseGrant,
      writeGrant: { ...baseGrant, role: 'executor', writable: true },
      now: 1000,
    });
    expect(restrictedRes.testRun?.status).toBe('SKIPPED');
    expect(restrictedRes.testRun?.reason).toBe('RESTRICTED_MODE');
    expect(restrictedRes.overallStatus).toBe('WARN');

    // Mock 1x1 PNG from host sandboxed browser verifier
    const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const trustedRes = await verifyDeliverable(
      gw,
      ws,
      { entryPath: 'index.html', assertions: [{ label: 'Go button', selector: '#go', expectExists: true }] },
      {
        effectiveMode: 'TRUSTED_HOST_EXECUTION',
        readGrant: { ...baseGrant, executionMode: 'TRUSTED_HOST_EXECUTION' },
        writeGrant: { ...baseGrant, role: 'executor', executionMode: 'TRUSTED_HOST_EXECUTION', writable: true },
        now: 2000,
        hostBrowserVerify: async (req) => {
          expect(req.html).toContain('<h1>Demo</h1>');
          return {
            status: 'PASS',
            title: 'Demo',
            visibleElements: 2,
            canvasCount: 0,
            svgCount: 0,
            consoleErrors: [],
            pageErrors: [],
            assertionResults: [{ label: 'Go button', passed: true, detail: 'Matched <button>' }],
            screenshotBase64: tinyPngB64,
            durationMs: 42,
          };
        },
      },
    );
    expect(trustedRes.overallStatus).toBe('PASS');
    expect(trustedRes.testRun?.status).toBe('PASS');
    expect(trustedRes.testRun?.stdout).toContain('TESTS_PASSED_OK');
    expect(trustedRes.screenshotPath).toBe('.agent-idea/docs/previews/preview-2000.png');
    expect(existsSync(join(ws, trustedRes.screenshotPath!))).toBe(true);

    // Live tool runner: ui.render_widget, deliverable.inspect, deliverable.verify
    const store = new SqliteStore(join(dbDir, 'rt.sqlite'));
    const clock = new RealClock();
    const persistence = new PersistenceWorker(store, clock);
    const runtime = RecoveryManager.recover(
      'p-ver',
      'ep-1',
      clock,
      store,
      persistence,
      new FakeEffectAdapter(),
      {
        applicationMaxTokens: 100_000,
        projectMaxTokens: 50_000,
        workGroupMaxTokens: 20_000,
        executionMaxTokens: 10_000,
        controlReservedTokens: 5_000,
      },
    );
    const registry = new CapabilityRegistry();
    const skillManager = new SkillManager(registry);
    const widgets: ReturnType<typeof normalizeInteractiveWidget>[] = [];
    const verified: unknown[] = [];

    const wRes = await executeLiveToolCall(
      {
        projectId: 'p-ver',
        sessionId: 'rep-1',
        role: 'reporter',
        workspaceRoot: ws,
        effectiveMode: 'RESTRICTED',
        runtime,
        registry,
        skillManager,
        clock,
        onUiWidget: (w) => widgets.push(w),
        onDeliverableVerified: (v) => verified.push(v),
      },
      {
        callId: 'c1',
        name: 'ui.render_widget',
        argumentsJson: '{}',
        parsedArguments: {
          widget: {
            kind: 'metrics',
            title: 'Verification Metrics',
            items: [{ label: 'Assets', value: 'OK', status: 'ok' }],
            actions: [{ label: 'Open Preview', actionType: 'preview-deliverable', entryPath: 'index.html' }],
          },
        },
      },
    );
    expect(wRes.ok).toBe(true);
    expect(widgets).toHaveLength(1);
    expect(widgets[0]?.kind).toBe('metrics');

    const inspRes = await executeLiveToolCall(
      {
        projectId: 'p-ver',
        sessionId: 'rep-1',
        role: 'reporter',
        workspaceRoot: ws,
        effectiveMode: 'RESTRICTED',
        runtime,
        registry,
        skillManager,
        clock,
      },
      { callId: 'c2', name: 'deliverable.inspect', argumentsJson: '{}', parsedArguments: {} },
    );
    expect(inspRes.ok).toBe(true);
    expect(JSON.parse(inspRes.output).suggestedEntry).toBe('index.html');

    const verRes = await executeLiveToolCall(
      {
        projectId: 'p-ver',
        sessionId: 'rep-1',
        role: 'reviewer',
        workspaceRoot: ws,
        effectiveMode: 'RESTRICTED',
        runtime,
        registry,
        skillManager,
        clock,
        onDeliverableVerified: (v) => verified.push(v),
      },
      { callId: 'c3', name: 'deliverable.verify', argumentsJson: '{}', parsedArguments: { entryPath: 'index.html' } },
    );
    expect(verRes.ok).toBe(true);
    expect(verified).toHaveLength(1);
    persistence.flush();
    store.close();
  });

  it('persists deliverable verifications and attaches auto preview widget via BackendIpcHandler', async () => {
    const appDataRoot = makeTempDir('agent-idea-ipc-dlv-data-');
    const sourceDir = makeTempDir('agent-idea-ipc-dlv-src-');
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(
      join(sourceDir, 'index.html'),
      '<!doctype html><html><head></head><body><button id="b">Play</button></body></html>',
      'utf8',
    );

    const h1 = new BackendIpcHandler(appDataRoot, undefined, async () => ({
      status: 'PASS',
      title: 'Play',
      visibleElements: 1,
      canvasCount: 0,
      svgCount: 0,
      consoleErrors: [],
      pageErrors: [],
      assertionResults: [],
      durationMs: 12,
    }));

    const openRes = await h1.handle({
      id: 'op-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-dlv',
      name: 'dlv-demo',
      targetDir: sourceDir,
    });
    expect(openRes.ok).toBe(true);

    const listRes = await h1.handle({ id: 'ls-1', type: 'DELIVERABLE_LIST', projectId: 'proj-dlv' });
    expect(listRes.ok).toBe(true);
    expect((listRes.data as { suggestedEntry: string }).suggestedEntry).toBe('index.html');

    const bdlRes = await h1.handle({
      id: 'bdl-1',
      type: 'DELIVERABLE_PREVIEW_BUNDLE',
      projectId: 'proj-dlv',
    });
    expect(bdlRes.ok).toBe(true);
    expect((bdlRes.data as { bundledHtml: string }).bundledHtml).toContain('<button id="b">Play</button>');

    const verRes = await h1.handle({
      id: 'ver-1',
      type: 'DELIVERABLE_VERIFY',
      projectId: 'proj-dlv',
      entryPath: 'index.html',
    });
    expect(verRes.ok).toBe(true);
    expect((verRes.data as { overallStatus: string }).overallStatus).toBe('PASS');

    const chatRes = await h1.handle({
      id: 'ch-1',
      type: 'CHAT_SEND',
      projectId: 'proj-dlv',
      text: 'Show the built game preview',
    });
    expect(chatRes.ok).toBe(true);
    expect((chatRes.data as { uiWidgets?: Array<{ kind: string }> }).uiWidgets?.[0]?.kind).toBe('deliverable-preview');
    h1.shutdown();

    // Restart and verify deliverableVerifications persisted in settings.json
    const h2 = new BackendIpcHandler(appDataRoot);
    await h2.handle({ id: 're-1', type: 'PROJECT_REOPEN', projectId: 'proj-dlv' });
    const list2 = await h2.handle({ id: 'ls-2', type: 'DELIVERABLE_LIST', projectId: 'proj-dlv' });
    expect(list2.ok).toBe(true);
    expect((list2.data as { verifications: unknown[] }).verifications).toHaveLength(1);
    const saved = JSON.parse(readFileSync(join(appDataRoot, 'settings.json'), 'utf8')) as {
      projectDeliverableVerifications?: Record<string, unknown[]>;
    };
    expect(saved.projectDeliverableVerifications?.['proj-dlv']).toHaveLength(1);
    h2.shutdown();
  });
});
