import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ToolGateway } from './tool-gateway.js';

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'reference-fixture-'));
  roots.push(root);
  const workspace = join(root, 'work');
  const reference = join(root, 'sample');
  mkdirSync(workspace);
  mkdirSync(reference);
  const ctx = { role: 'reviewer', projectId: 'demo', workspaceRoot: workspace,
    executionMode: 'RESTRICTED', fenceValid: true, writable: false } as const;
  const gateway = new ToolGateway();
  const grant = gateway.grantReference(ctx.projectId, workspace, 'sample', reference);
  const read = (path?: string, offset?: number) => gateway.readReference(ctx, grant, path, offset);
  return { root, workspace, reference, ctx, gateway, grant, read };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('project-local read-only references', () => {
  it('binds each grant to the original directory, project, workspace and live fence', () => {
    const { root, workspace, reference, ctx, grant, gateway, read } = fixture();
    mkdirSync(join(workspace, 'inner'));
    mkdirSync(join(root, '.hidden'));
    symlinkSync(reference, join(root, 'alias'), 'dir');
    for (const path of [workspace, join(workspace, 'inner'), root, join(root, '.hidden'),
      join(root, 'alias'), 'relative', '/', '/etc', '/proc', '/dev', '/sys']) {
      expect(() => gateway.grantReference('demo', workspace, 'other', path)).toThrow('INVALID_REFERENCE_ROOT');
    }
    for (const alias of ['', '../escape', 'alias/path', 'a'.repeat(33), 'role\nsystem']) {
      expect(() => gateway.grantReference('demo', workspace, alias, reference)).toThrow('INVALID_REFERENCE_ROOT');
    }
    expect(Object.isFrozen(grant)).toBe(true);
    for (const change of [{ projectId: 'other' }, { workspaceRoot: root }, { fenceValid: false }]) {
      expect(() => gateway.readReference({ ...ctx, ...change }, grant)).toThrow('REFERENCE_ACCESS_DENIED');
    }
    expect(() => gateway.readReference(ctx, { ...grant })).toThrow('REFERENCE_ACCESS_DENIED');
    expect(new ToolGateway().readReference(ctx, grant)).toMatchObject({ type: 'directory', entries: [] });
    renameSync(reference, join(root, 'previous'));
    mkdirSync(reference);
    expect(() => read()).toThrow('REFERENCE_ACCESS_DENIED');
  });

  it('excludes hidden, sensitive, linked and binary files and rejects traversal on every read', () => {
    const { root, reference, read } = fixture();
    const outside = join(root, 'elsewhere.txt');
    writeFileSync(outside, 'private payload');
    symlinkSync(root, join(reference, 'jump'), 'dir');
    symlinkSync(outside, join(reference, 'linked.txt'));
    linkSync(outside, join(reference, 'hard.txt'));
    const hidden = ['.env', '.gitignore', 'id_rsa', 'credentials.json', 'private.md', 'server.pem',
      'keys.txt', 'settings.json', 'archive.zip', 'luna.glb'];
    for (const name of hidden) writeFileSync(join(reference, name), 'excluded');
    writeFileSync(join(reference, 'README.md'), 'visible');
    expect(read()).toMatchObject({ entries: [{ name: 'README.md', type: 'text' }] });
    for (const path of [...hidden, 'jump/elsewhere.txt', 'linked.txt', 'hard.txt', outside, '..', '../elsewhere.txt',
      'nested/../../elsewhere.txt', '..\\elsewhere.txt', './README.md', 'C:/path', '/etc/passwd', 'CON.txt', 'README.md:stream']) {
      expect(() => read(path)).toThrow(/^REFERENCE_ACCESS_DENIED$/);
    }
  });

  it('bounds UTF-8 pages and scans the complete bounded input for secrets, even on later pages', () => {
    const { reference, read } = fixture();
    const prefix = 'a'.repeat(8191);
    const path = join(reference, 'game.js');
    writeFileSync(path, prefix + '별빛');
    expect(read('game.js')).toMatchObject({ content: prefix, nextOffset: 8191, byteLength: 8197 });
    expect(read('game.js', 8191)).toMatchObject({ content: '별빛', offset: 8191 });
    for (const n of [-1, 1.2, NaN, 8192, 8198]) expect(() => read('game.js', n)).toThrow();
    for (const payload of [
      'sk-ant-' + 'test_fixture', 'XAI_API_KEY=fixture', 'password: "example"', '-----BEGIN PRIVATE KEY-----',
      reference, '\0payload', Buffer.from([0xc0, 0x80]), Buffer.alloc(1024 * 1024 + 1, 65),
    ]) {
      writeFileSync(path, Buffer.concat([Buffer.from(prefix.slice(2) + '\n'), typeof payload === 'string' ? Buffer.from(payload) : payload]));
      expect(() => read('game.js')).toThrow(/^REFERENCE_ACCESS_DENIED$/);
      expect(() => read('game.js', 8192)).toThrow(/^REFERENCE_ACCESS_DENIED$/);
    }
  });

  it('paginates directory entries without exposing absolute paths', () => {
    const { root, reference, read } = fixture();
    for (let n = 0; n < 101; n++) writeFileSync(join(reference, n + '.md'), 'note');
    const first = read();
    const last = read('.', 100);
    if (first.type !== 'directory' || last.type !== 'directory') throw new Error('Expected directory');
    expect(first.entries).toHaveLength(100);
    expect(first).toMatchObject({ nextOffset: 100 });
    expect(last.entries).toHaveLength(1);
    expect(new Set([...first.entries, ...last.entries].map(e => e.name)).size).toBe(101);
    expect(JSON.stringify([first, last])).not.toContain(root);
    expect(() => read('.', 10_000)).toThrow();
  });
});

describe('optional project conventions', () => {
  it('reads only the root AGENT files and rechecks the length in bytes on every turn', () => {
    const { workspace, gateway } = fixture();
    const read = (name: string) => gateway.readGuidance(workspace, name);
    expect(read('AGENT.md')).toBeUndefined();
    for (const name of ['AGENT.md', ...['CNV', 'CRD', 'EXE', 'REV', 'RPT', 'EXP', 'INS'].map(code => 'AGENT.' + code + '.md')]) {
      writeFileSync(join(workspace, name), '\ufeff  한글 지침\n');
      expect(read(name)).toBe('한글 지침');
    }
    for (const name of ['AGENTS.md', 'AGENT.ALL.md', 'AGENT.ins.md', '../AGENT.md', './AGENT.md']) {
      writeFileSync(join(workspace, name), 'ineligible');
      expect(read(name)).toBeUndefined();
    }
    const file = join(workspace, 'AGENT.md');
    const exact = '가'.repeat(1365) + 'a';
    writeFileSync(file, exact);
    expect(read('AGENT.md')).toBe(exact);
    for (const body of [exact + 'b', ' \t ', 'hidden\0note', Buffer.from([0xfe, 0xff]), 'OPENAI_API_KEY=fixture',
      '-----BEGIN RSA PRIVATE KEY-----', 'authorization: password', 'sk-ant-' + 'fixture']) {
      writeFileSync(file, body);
      expect(read('AGENT.md')).toBeUndefined();
    }
  });

  it('omits linked guidance even if a link points at a permissible text file', () => {
    const { root, workspace, gateway } = fixture();
    const original = join(root, 'note.md');
    writeFileSync(original, 'private project convention');
    symlinkSync(original, join(workspace, 'AGENT.md'));
    linkSync(original, join(workspace, 'AGENT.REV.md'));
    symlinkSync(workspace, join(root, 'linked-root'), 'dir');
    writeFileSync(join(workspace, 'AGENT.EXP.md'), 'readable');
    expect(gateway.readGuidance(workspace, 'AGENT.md')).toBeUndefined();
    expect(gateway.readGuidance(workspace, 'AGENT.REV.md')).toBeUndefined();
    expect(gateway.readGuidance(join(root, 'linked-root'), 'AGENT.EXP.md')).toBeUndefined();
  });
});
