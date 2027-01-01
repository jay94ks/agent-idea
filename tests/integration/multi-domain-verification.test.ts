import { existsSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { RealClock } from '@agent-idea/contracts';
import { composeRolePrompt } from '@agent-idea/model-openai';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, RecoveryManager } from '@agent-idea/runtime';
import { ToolGateway } from '@agent-idea/workspace';
import {
  detectVerificationEnvironment,
  discoverDeliverables,
  inspectBinaryFormat,
  inspectDeliverableAsset,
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

function makeFakePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(32);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length & type
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeFakePe32PlusGui(): Buffer {
  const buf = Buffer.alloc(160);
  buf[0] = 0x4d; // M
  buf[1] = 0x5a; // Z
  buf.writeUInt32LE(0x40, 0x3c); // e_lfanew
  buf.write('PE\0\0', 0x40, 'ascii');
  buf.writeUInt16LE(0x8664, 0x44); // AMD64
  buf.writeUInt16LE(0x20b, 0x58); // PE32+
  buf.writeUInt16LE(2, 0x58 + 68); // Windows GUI subsystem
  return buf;
}

function makeStoredZip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 8); // stored
    lh.writeUInt32LE(f.data.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lh, 30);
    localParts.push(lh, f.data);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 10); // stored
    cd.writeUInt32LE(f.data.length, 20);
    cd.writeUInt32LE(f.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += lh.length + f.data.length;
  }
  const cdSize = cdParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...cdParts, eocd]);
}

function makeFakeElf64(): Buffer {
  const buf = Buffer.alloc(16);
  buf[0] = 0x7f;
  buf[1] = 0x45;
  buf[2] = 0x4c;
  buf[3] = 0x46;
  buf[4] = 2; // 64-bit
  return buf;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Multi-Domain Testing & Verification Engine', () => {
  it('bounds large binary and UTF-8 previews and enforces read fences', () => {
    const ws = makeTempDir('mdv-preview-');
    const gw = new ToolGateway();
    const grant = { role: 'reviewer', executionMode: 'RESTRICTED', workspaceRoot: ws, writable: false, fenceValid: true } as const;
    const read = vi.spyOn(gw, 'readWorkspaceBytes');
    const full = vi.spyOn(gw, 'readWorkspaceFile');
    writeFileSync(join(ws, 'big.bin'), 'abc');
    truncateSync(join(ws, 'big.bin'), 32 * 1024 * 1024);
    expect(inspectDeliverableAsset(gw, ws, 'big.bin', grant)).toMatchObject({ kind: 'binary', byteLength: 33554432 });
    expect(read.mock.results[0]?.value.length).toBe(2048);
    writeFileSync(join(ws, '문서.md'), '별'.repeat(800_000));
    const doc = inspectDeliverableAsset(gw, ws, '문서.md', grant);
    expect(doc.kind).toBe('markdown');
    expect(doc.text).toBe('별'.repeat(200_000));
    expect(doc.truncated).toBe(true);
    expect(full).not.toHaveBeenCalled();
    expect(() => inspectDeliverableAsset(gw, ws, 'big.bin', { ...grant, fenceValid: false })).toThrow('FENCE_DENIED');
    expect(() => gw.readWorkspaceBytes(grant, '../outside', 10)).toThrow(/PATH_/);
    expect(() => gw.readWorkspaceBytes(grant, 'big.bin', -1)).toThrow('INVALID_BYTE_LIMIT');
  });

  it('rejects truncated or oversized ZIP evidence even when the file starts with a local header', async () => {
    const ws = makeTempDir('mdv-bad-zip-');
    const gw = new ToolGateway();
    const grant = { role: 'reviewer', executionMode: 'RESTRICTED', workspaceRoot: ws, writable: false, fenceValid: true } as const;
    const zip = makeStoredZip([{ name: 'app.exe', data: makeFakePe32PlusGui() }]);
    writeFileSync(join(ws, 'broken.zip'), zip.subarray(0, -1));
    writeFileSync(join(ws, 'large.zip'), zip);
    truncateSync(join(ws, 'large.zip'), 64 * 1024 * 1024 + 1);
    const result = await verifyDeliverable(gw, ws, {
      runTests: false,
      artifactChecks: ['broken.zip', 'large.zip'].map(path => ({ path, expectFormat: 'zip' })),
    }, { effectiveMode: 'RESTRICTED', readGrant: grant, writeGrant: grant, now: 101 });
    expect(result.overallStatus).toBe('FAIL');
    expect(result.artifactResults?.map(r => r.status)).toEqual(['FAIL', 'FAIL']);
    expect(result.artifactResults?.[0]?.assertionResults.at(-1)?.detail).toContain('central directory');
    expect(result.artifactResults?.[1]?.assertionResults.at(-1)?.detail).toContain('64 MiB');
  });

  it('discovers profiles, targets, and suggested commands across Python CLI, Rust, Go API, Firmware, Data/ML, and Docs', () => {
    // Python CLI
    const pyWs = makeTempDir('mdv-py-');
    writeFileSync(join(pyWs, 'pyproject.toml'), '[project]\nname = "demo"\n', 'utf8');
    writeFileSync(join(pyWs, 'main.py'), 'print("hi")\n', 'utf8');
    writeFileSync(join(pyWs, 'test_main.py'), 'def test_ok(): pass\n', 'utf8');
    const pyDisc = discoverDeliverables(pyWs, { executionMode: 'RESTRICTED' });
    expect(pyDisc.detectedProfiles).toContain('cli');
    expect(pyDisc.detectedProfiles).toContain('library');
    expect(pyDisc.primaryProfile).toBe('cli');
    expect(pyDisc.environment?.toolchains).toHaveProperty('node', true);
    expect(pyDisc.recommendedChecks).toContain('cli-checks');

    // Rust library/CLI
    const rsWs = makeTempDir('mdv-rs-');
    mkdirSync(join(rsWs, 'src'), { recursive: true });
    writeFileSync(join(rsWs, 'Cargo.toml'), '[package]\nname = "demo"\n', 'utf8');
    writeFileSync(join(rsWs, 'src', 'main.rs'), 'fn main() {}\n', 'utf8');
    const rsDisc = discoverDeliverables(rsWs);
    expect(rsDisc.detectedProfiles).toContain('cli');
    expect(rsDisc.suggestedBuildCommand).toBe('cargo build');
    expect(rsDisc.suggestedTestCommand).toBe('cargo test');
    expect(rsDisc.suggestedLintCommand).toBe('cargo check');

    // Go API service
    const goWs = makeTempDir('mdv-go-');
    writeFileSync(join(goWs, 'go.mod'), 'module example.com/api\nrequire github.com/gin-gonic/gin v1.9.0\n', 'utf8');
    writeFileSync(join(goWs, 'server.go'), 'package main\n', 'utf8');
    const goDisc = discoverDeliverables(goWs);
    expect(goDisc.detectedProfiles).toContain('api-service');
    expect(goDisc.suggestedBuildCommand).toBe('go build ./...');
    expect(goDisc.suggestedTestCommand).toBe('go test ./...');
    expect(goDisc.suggestedLintCommand).toBe('go vet ./...');

    // Firmware/OS
    const fwWs = makeTempDir('mdv-fw-');
    writeFileSync(join(fwWs, 'kernel.elf'), makeFakeElf64());
    writeFileSync(join(fwWs, 'linker.ld'), 'ENTRY(_start)\n', 'utf8');
    const fwDisc = discoverDeliverables(fwWs);
    expect(fwDisc.primaryProfile).toBe('firmware-os');
    expect(fwDisc.recommendedChecks).toContain('qemu-emulator-boot');

    // Data/ML
    const mlWs = makeTempDir('mdv-ml-');
    writeFileSync(join(mlWs, 'analysis.ipynb'), JSON.stringify({ cells: [] }), 'utf8');
    const mlDisc = discoverDeliverables(mlWs);
    expect(mlDisc.primaryProfile).toBe('data-ml');
    expect(mlDisc.recommendedChecks).toContain('notebook-json-static');

    // Docs/Assets
    const docWs = makeTempDir('mdv-doc-');
    writeFileSync(join(docWs, 'README.md'), '# Hello\n', 'utf8');
    const docDisc = discoverDeliverables(docWs);
    expect(docDisc.primaryProfile).toBe('docs-assets');
  });

  it('runs zero-execution static & artifactChecks in RESTRICTED mode (PNG dims, ELF magic, JSONPath, broken links, traversal block) and skips shell/CLI/service/emulator', async () => {
    const ws = makeTempDir('mdv-art-');
    writeFileSync(join(ws, 'sprite.png'), makeFakePng(64, 32));
    writeFileSync(join(ws, 'firmware.elf'), makeFakeElf64());
    writeFileSync(join(ws, 'config.json'), JSON.stringify({ app: { version: '2.1.0', flags: ['fast'] } }), 'utf8');
    writeFileSync(join(ws, 'bad.ipynb'), JSON.stringify({ metadata: {} }), 'utf8');
    writeFileSync(join(ws, 'guide.md'), '# Guide\nSee [existing](config.json) and [missing](nope.md).\n', 'utf8');
    writeFileSync(join(ws, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>', 'utf8');

    const gw = new ToolGateway();
    const readGrant = {
      projectId: 'p-art',
      role: 'reviewer' as const,
      executionMode: 'RESTRICTED' as const,
      workspaceRoot: ws,
      readOnlySkillRoots: [],
      writable: false,
      fenceValid: true,
    };
    const writeGrant = { ...readGrant, role: 'executor' as const, writable: true };

    // Passing artifact checks + skipped execution checks
    const res = await verifyDeliverable(
      gw,
      ws,
      {
        artifactChecks: [
          { label: 'Sprite PNG', path: 'sprite.png', expectFormat: 'png', minBytes: 24 },
          { label: 'Kernel ELF', path: 'firmware.elf', expectFormat: 'elf' },
          { label: 'Config JSONPath', path: 'config.json', expectFormat: 'json', expectJsonPaths: [{ path: 'app.version', equals: '2.1.0' }, { path: 'app.flags[0]', equals: 'fast' }] },
          { label: 'Icon SVG', path: 'icon.svg', expectFormat: 'svg' },
          { label: 'Traversal blocked', path: '../secret.txt', expectExists: true },
        ],
        cliChecks: [{ command: 'node -e "console.log(1)"' }],
        serviceCheck: { startCommand: 'node server.js', requests: [{ path: '/health' }] },
        emulatorCheck: { arch: 'riscv64', kernelPath: 'firmware.elf' },
      },
      {
        effectiveMode: 'RESTRICTED',
        readGrant,
        writeGrant,
        now: 12345,
      },
    );

    expect(res.overallStatus).toBe('FAIL'); // bad.ipynb + broken link + traversal check
    expect(res.staticChecks.syntaxErrors.some((e) => e.file === 'bad.ipynb')).toBe(true);
    expect(res.staticChecks.brokenLinks?.some((b) => b.target === 'nope.md')).toBe(true);
    expect(res.artifactResults?.[0]?.status).toBe('PASS');
    expect(res.artifactResults?.[0]?.dimensions).toEqual({ width: 64, height: 32 });
    expect(res.artifactResults?.[1]?.status).toBe('PASS');
    expect(res.artifactResults?.[1]?.detectedFormat).toBe('elf');
    expect(res.artifactResults?.[2]?.status).toBe('PASS');
    expect(res.artifactResults?.[3]?.status).toBe('PASS');
    expect(res.artifactResults?.[4]?.status).toBe('FAIL');
    expect(res.cliResults?.[0]?.status).toBe('SKIPPED');
    expect(res.cliResults?.[0]?.reason).toBe('RESTRICTED_MODE');
    expect(res.serviceResult?.status).toBe('SKIPPED');
    expect(res.emulatorResult?.status).toBe('SKIPPED');

    // Asset preview helper
    const pngPrev = inspectDeliverableAsset(gw, ws, 'sprite.png', readGrant);
    expect(pngPrev.kind).toBe('image');
    expect(pngPrev.dimensions).toEqual({ width: 64, height: 32 });
    const mdPrev = inspectDeliverableAsset(gw, ws, 'guide.md', readGrant);
    expect(mdPrev.kind).toBe('markdown');
    expect(mdPrev.text).toContain('# Guide');
    const jsonPrev = inspectDeliverableAsset(gw, ws, 'config.json', readGrant);
    expect(jsonPrev.kind).toBe('code');
  });

  it('executes sandboxed cliChecks with stdin, JSONPath, stderr empty, and created-file assertions', async () => {
    const ws = makeTempDir('mdv-cli-');
    writeFileSync(
      join(ws, 'cli.js'),
      `const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8').trim();
if (process.argv.includes('--write')) fs.writeFileSync('out.txt', input);
console.log(JSON.stringify({ ok: true, echoed: input, count: input.length }));
`,
      'utf8',
    );

    const gw = new ToolGateway();
    const readGrant = {
      projectId: 'p-cli',
      role: 'reviewer' as const,
      executionMode: 'TRUSTED_HOST_EXECUTION' as const,
      workspaceRoot: ws,
      readOnlySkillRoots: [],
      writable: false,
      fenceValid: true,
    };
    const writeGrant = { ...readGrant, role: 'executor' as const, writable: true };

    const passRes = await verifyDeliverable(
      gw,
      ws,
      {
        profile: 'cli',
        runTests: false,
        cliChecks: [
          {
            label: 'Echo JSON stdin',
            command: 'node cli.js --write',
            stdin: 'hello-sandbox',
            expectExitCode: 0,
            expectStderrEmpty: true,
            expectJsonStdout: true,
            expectJsonPaths: [
              { path: 'ok', equals: true },
              { path: 'echoed', equals: 'hello-sandbox' },
            ],
            expectFilesCreated: ['out.txt'],
          },
        ],
      },
      { effectiveMode: 'TRUSTED_HOST_EXECUTION', readGrant, writeGrant, now: 2000 },
    );
    expect(passRes.overallStatus).toBe('PASS');
    expect(passRes.cliResults?.[0]?.status).toBe('PASS');
    expect(existsSync(join(ws, 'out.txt'))).toBe(true);

    // Negative assertion: wrong exit code fails cleanly
    const failRes = await verifyDeliverable(
      gw,
      ws,
      {
        profile: 'cli',
        runTests: false,
        cliChecks: [
          {
            label: 'Expect failure mismatch',
            command: 'node -e "process.exit(3)"',
            expectExitCode: 0,
          },
        ],
      },
      { effectiveMode: 'TRUSTED_HOST_EXECUTION', readGrant, writeGrant, now: 2001 },
    );
    expect(failRes.overallStatus).toBe('FAIL');
    expect(failRes.cliResults?.[0]?.exitCode).toBe(3);
  });

  it('executes ephemeral in-sandbox HTTP serviceCheck over private loopback and handles status mismatches', async () => {
    const ws = makeTempDir('mdv-svc-');
    writeFileSync(
      join(ws, 'server.js'),
      `const http = require('node:http');
const port = Number(process.env.PORT || 0);
const srv = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-App': 'svc-demo' });
    res.end(JSON.stringify({ status: 'ok', service: 'demo' }));
    return;
  }
  if (req.url === '/echo' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ received: JSON.parse(body || '{}') }));
    });
    return;
  }
  res.writeHead(404);
  res.end('not found');
});
srv.listen(port, '127.0.0.1');
`,
      'utf8',
    );

    const gw = new ToolGateway();
    const readGrant = {
      projectId: 'p-svc',
      role: 'reviewer' as const,
      executionMode: 'TRUSTED_HOST_EXECUTION' as const,
      workspaceRoot: ws,
      readOnlySkillRoots: [],
      writable: false,
      fenceValid: true,
    };
    const writeGrant = { ...readGrant, role: 'executor' as const, writable: true };

    const okRes = await verifyDeliverable(
      gw,
      ws,
      {
        profile: 'api-service',
        runTests: false,
        serviceCheck: {
          label: 'Demo HTTP API',
          startCommand: 'node server.js',
          readyPath: '/health',
          requests: [
            {
              label: 'Health check',
              method: 'GET',
              path: '/health',
              expectStatus: 200,
              expectHeaders: { 'x-app': 'svc-demo' },
              expectJsonPaths: [{ path: 'status', equals: 'ok' }],
            },
            {
              label: 'Echo POST',
              method: 'POST',
              path: '/echo',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ msg: 'hi' }),
              expectStatus: 201,
              expectJsonPaths: [{ path: 'received.msg', equals: 'hi' }],
            },
          ],
        },
      },
      { effectiveMode: 'TRUSTED_HOST_EXECUTION', readGrant, writeGrant, now: 3000 },
    );

    expect(okRes.serviceResult?.ready).toBe(true);
    expect(okRes.serviceResult?.status).toBe('PASS');
    expect(okRes.overallStatus).toBe('PASS');

    // Negative check: expect 200 on 404 endpoint
    const badRes = await verifyDeliverable(
      gw,
      ws,
      {
        profile: 'api-service',
        runTests: false,
        serviceCheck: {
          startCommand: 'node server.js',
          readyPath: '/health',
          requests: [{ method: 'GET', path: '/missing', expectStatus: 200 }],
        },
      },
      { effectiveMode: 'TRUSTED_HOST_EXECUTION', readGrant, writeGrant, now: 3001 },
    );
    expect(badRes.serviceResult?.status).toBe('FAIL');
    expect(badRes.overallStatus).toBe('FAIL');
  });

  it('degrades emulatorCheck cleanly to UNAVAILABLE (WARN) when QEMU binary is absent and exposes live tools + IPC asset preview', async () => {
    const ws = makeTempDir('mdv-emu-');
    const dbDir = makeTempDir('mdv-db-');
    const appDataRoot = makeTempDir('mdv-ipc-');
    writeFileSync(join(ws, 'fw.elf'), makeFakeElf64());
    writeFileSync(join(ws, 'notes.md'), '# Notes\nAll good.\n', 'utf8');

    const gw = new ToolGateway();
    const readGrant = {
      projectId: 'p-emu',
      role: 'reviewer' as const,
      executionMode: 'TRUSTED_HOST_EXECUTION' as const,
      workspaceRoot: ws,
      readOnlySkillRoots: [],
      writable: false,
      fenceValid: true,
    };
    const writeGrant = { ...readGrant, role: 'executor' as const, writable: true };

    const emuRes = await verifyDeliverable(
      gw,
      ws,
      {
        profile: 'firmware-os',
        runTests: false,
        emulatorCheck: { arch: 'riscv64', kernelPath: 'fw.elf' },
      },
      { effectiveMode: 'TRUSTED_HOST_EXECUTION', readGrant, writeGrant, now: 4000 },
    );
    // Either UNAVAILABLE (WARN) when qemu-system-riscv64 is absent, or FAIL/PASS if installed
    expect(['UNAVAILABLE', 'PASS', 'FAIL']).toContain(emuRes.emulatorResult?.status);
    if (emuRes.emulatorResult?.status === 'UNAVAILABLE') {
      expect(emuRes.overallStatus).toBe('WARN');
    }

    // Live tool runner exposes primaryProfile and artifactChecks
    const store = new SqliteStore(join(dbDir, 'rt.sqlite'));
    const clock = new RealClock();
    const persistence = new PersistenceWorker(store, clock);
    const runtime = RecoveryManager.recover(
      'p-emu',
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

    const ins = await executeLiveToolCall(
      {
        projectId: 'p-emu',
        sessionId: 'rev-1',
        role: 'reviewer',
        workspaceRoot: ws,
        effectiveMode: 'RESTRICTED',
        runtime,
        registry,
        skillManager,
        clock,
      },
      {
        id: 'c1',
        name: 'deliverable.inspect',
        argumentsJson: '{}',
        parsedArguments: {},
      },
    );
    expect(ins.ok).toBe(true);
    const insData = JSON.parse(ins.output) as { primaryProfile: string; environment: { toolchains: Record<string, boolean> } };
    expect(insData.primaryProfile).toBe('firmware-os');
    expect(insData.environment.toolchains).toHaveProperty('node', true);

    // IPC DELIVERABLE_ASSET_PREVIEW
    const handler = new BackendIpcHandler(appDataRoot);
    const open = await handler.handle({
      id: 'op-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-mdv',
      name: 'mdv-demo',
      targetDir: ws,
    });
    expect(open.ok).toBe(true);
    const prev = await handler.handle({
      id: 'pv-1',
      type: 'DELIVERABLE_ASSET_PREVIEW',
      projectId: 'proj-mdv',
      path: 'notes.md',
    });
    expect(prev.ok).toBe(true);
    expect((prev.data as { kind: string }).kind).toBe('markdown');
    handler.shutdown();

    // Prompt composer advertises multi-domain verification
    const composed = composeRolePrompt({
      role: 'executor',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      latestTurn: 'Verify deliverable',
    });
    expect(composed.instructions).toContain('Multi-Domain Deliverable Verification');
    expect(composed.tools.some((t) => t.name === 'deliverable.verify')).toBe(true);
  });

  it('detects transitioned Windows desktop-gui projects, parses PE32+ GUI headers, verifies ZIP packages in RESTRICTED mode, and reports cross-compile toolchains + allowNetwork', async () => {
    const ws = makeTempDir('mdv-win-');
    mkdirSync(join(ws, 'desktop'), { recursive: true });
    mkdirSync(join(ws, 'dist'), { recursive: true });
    writeFileSync(join(ws, 'index.html'), '<!doctype html><html><body><h1>App</h1></body></html>', 'utf8');
    writeFileSync(join(ws, 'ms-v5-2-preview.html'), '<html><body>fixture</body></html>', 'utf8');
    writeFileSync(join(ws, 'desktop', 'main_windows.go'), 'package main\n', 'utf8');
    writeFileSync(join(ws, 'desktop', 'package.py'), 'print("pack")\n', 'utf8');
    const peBuf = makeFakePe32PlusGui();
    expect(inspectBinaryFormat(peBuf, 'App.exe')).toEqual({
      format: 'pe',
      detail: 'PE32+ AMD64 Windows GUI executable',
    });
    const zipBuf = makeStoredZip([
      { name: 'Starlight-Minesweeper.exe', data: peBuf },
      { name: 'index.html', data: Buffer.from('<html></html>', 'utf8') },
      { name: 'manifest.json', data: Buffer.from('{"ok":true}', 'utf8') },
    ]);
    writeFileSync(join(ws, 'dist', 'Starlight-Minesweeper-windows-amd64.zip'), zipBuf);

    const disc = discoverDeliverables(ws, { executionMode: 'RESTRICTED', allowNetwork: false });
    expect(disc.primaryProfile).toBe('desktop-gui');
    expect(disc.detectedProfiles).toContain('web');
    expect(disc.suggestedEntry).toBe('index.html'); // acceptance fixture ranked below index.html
    expect(disc.targets.some((t) => t.kind === 'desktop-package' && t.path.endsWith('.zip'))).toBe(true);
    expect(disc.environment?.allowNetwork).toBe(false);
    expect(disc.environment?.toolchains).toHaveProperty('mingw64');
    expect(disc.environment?.toolchains).toHaveProperty('zip');
    expect(disc.environment?.toolchains).toHaveProperty('unzip');

    const envDirect = detectVerificationEnvironment({ allowNetwork: true });
    expect(envDirect.allowNetwork).toBe(true);

    const gw = new ToolGateway();
    const readGrant = {
      projectId: 'p-win',
      role: 'reviewer' as const,
      executionMode: 'RESTRICTED' as const,
      workspaceRoot: ws,
      readOnlySkillRoots: [],
      writable: false,
      fenceValid: true,
    };
    const writeGrant = { ...readGrant, role: 'executor' as const, writable: true };

    const verRes = await verifyDeliverable(
      gw,
      ws,
      {
        runTests: false,
        artifactChecks: [
          {
            label: 'Windows release ZIP',
            path: 'dist/Starlight-Minesweeper-windows-amd64.zip',
            expectFormat: 'zip',
            expectArchiveEntries: ['Starlight-Minesweeper.exe', 'index.html', 'manifest.json'],
            expectArchiveContainsPe: true,
          },
        ],
      },
      { effectiveMode: 'RESTRICTED', readGrant, writeGrant, now: 5000 },
    );
    expect(verRes.overallStatus).toBe('PASS');
    expect(verRes.artifactResults?.[0]?.archiveEntriesCount).toBe(3);
    expect(verRes.artifactResults?.[0]?.embeddedPeDetails?.[0]).toContain('PE32+ AMD64 Windows GUI executable');
  });
});
