import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolGateway } from '@agent-idea/workspace';
import { verifyDeliverable, type VerifyDeliverableOptions } from '../../apps/backend/src/deliverable-verifier.js';

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'document-check-'));
  roots.push(root);
  const gateway = new ToolGateway();
  const readGrant = {
    role: 'reviewer' as const, executionMode: 'RESTRICTED' as const,
    workspaceRoot: root, writable: false, fenceValid: true,
  };
  const writeGrant = { ...readGrant, role: 'executor' as const, writable: true };
  const verify = (options: VerifyDeliverableOptions = {}) => verifyDeliverable(gateway, root, options, {
    effectiveMode: 'RESTRICTED', readGrant, writeGrant, now: 1000,
  });
  const write = (file: string, data: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), data);
  };
  return { root, gateway, write, verify };
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Document evidence in a restricted workspace', () => {
  it('rejects an empty directory, including when only its own previous reports exist', async () => {
    const { verify, write } = fixture();
    for (let i = 0; i < 2; i++) {
      expect(await verify()).toMatchObject({
        profile: 'docs-assets', overallStatus: 'FAIL',
        staticChecks: { entryExists: false, checkedFilesCount: 0, incompleteReason: 'NO_DELIVERABLE_FILES' },
      });
    }
    write('large.md', 'x'.repeat(512_001));
    expect(await verify()).toMatchObject({
      overallStatus: 'WARN', staticChecks: { entryExists: true, checkedFilesCount: 0, incompleteReason: 'NO_FILES_INSPECTED' },
    });
  });

  it('preserves Markdown checks for a missing file and accepts a linked local chapter', async () => {
    const { verify, write } = fixture();
    write('README.md', '# 예시\n[근거](evidence.md)\n');
    expect(await verify()).toMatchObject({
      overallStatus: 'FAIL', staticChecks: { brokenLinks: [{ file: 'README.md', target: 'evidence.md' }] },
    });
    write('evidence.md', '# 출처\n[표](tables/table%201.csv?version=1)\n');
    write('tables/table 1.csv', 'value\n1\n');
    expect(await verify()).toMatchObject({ overallStatus: 'PASS', staticChecks: { checkedFilesCount: 3 } });
  });

  it('reports a missing literal section in the original HTML and its artifact check', async () => {
    const { verify, write } = fixture();
    const link = '<a href="#missing">참고</a>';
    write('index.html', link + '<!-- <h2 id="missing"> -->' +
      '<script>const fake = ' + JSON.stringify('<h2 id="missing">') + ';</script>' +
      '<div data-id="missing" title=" id=missing"></div>');
    const checks = { artifactChecks: [{ path: 'index.html', checkRelativeLinks: true }] };
    expect(await verify(checks)).toMatchObject({
      overallStatus: 'FAIL', staticChecks: { brokenLinks: [{ file: 'index.html', target: '#missing' }] },
      artifactResults: [{ status: 'FAIL' }],
    });
    write('index.html', link + '<a name="missing"></a>');
    expect(await verify(checks)).toMatchObject({ overallStatus: 'PASS', artifactResults: [{ status: 'PASS' }] });
  });

  it('resolves literal IDs across local pages once, with query strings, escapes, and case-sensitive fragments', async () => {
    const { verify, write, gateway } = fixture();
    const read = vi.spyOn(gateway, 'readWorkspaceBytes');
    const page = '../ch%201.html?x=1';
    write('paper/index.html', '<h1 id="요약">결과</h1><a href="#%EC%9A%94%EC%95%BD">요약</a>' +
      '<a href="' + page + '#Results">a</a><a href="' + page + '#b%26c">b</a>' +
      '<a href="' + page + '#results">c</a><a href="absent.html#item">d</a>');
    write('ch 1.html', '<h2 ID=Results>Text</h2><h3 id="b&amp;c"></h3>');
    const result = await verify({ entryPath: 'paper/index.html' });
    expect(result.overallStatus).toBe('FAIL');
    expect(result.staticChecks.brokenLinks).toEqual([
      { file: 'paper/index.html', target: page + '#results' },
      { file: 'paper/index.html', target: 'absent.html#item' },
    ]);
    expect(read.mock.calls.map(([, path]) => path)).toEqual(['ch 1.html']);
  });

  it('excludes external links, application routes and inert markup while retaining missing CSS failures', async () => {
    const { verify, write } = fixture();
    const html = '<a href="#">a</a><a href="#top">b</a><a href="#/select">c</a>' +
      '<a href="#!start">d</a><a href="https://example.org/x.html#outside">e</a>' +
      '<a href="//example.org/y.html#foreign">f</a><a href="#:~:text=example">g</a>' +
      '<textarea><a href="#fake">z</a></textarea><template><a href="#fake">z</a></template>';
    write('index.html', html);
    expect((await verify()).overallStatus).toBe('PASS');
    write('index.html', '<link rel="stylesheet" href="paper.css">' + html);
    expect(await verify()).toMatchObject({ overallStatus: 'FAIL', staticChecks: { missingAssets: ['paper.css'] } });
  });

  it('keeps traversal, private links and symlink targets outside the granted document reads', async () => {
    const outside = fixture();
    const { verify, write, gateway, root } = fixture();
    const read = vi.spyOn(gateway, 'readWorkspaceBytes');
    outside.write('other.html', '<p id="secret"></p>');
    write('.agent-idea/docs/private.html', '<p id="secret"></p>');
    symlinkSync(outside.root, join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    const targets = ['%2e%2e/other.html#secret', '.agent-idea/docs/private.html#secret', 'alias/other.html#secret'];
    write('index.html', targets.map(t => '<a href="' + t + '">link</a>').join(''));
    const result = await verify();
    expect(result.overallStatus).toBe('FAIL');
    expect(result.staticChecks.brokenLinks?.map(b => b.target)).toEqual(targets);
    expect(read).not.toHaveBeenCalled();
  });

  it('does not certify uninspected anchors in a truncated chapter', async () => {
    const { verify, write } = fixture();
    write('index.html', '<a href="appendix.html#details">appendix</a>');
    write('appendix.html', 'x'.repeat(1024 * 1024) + '<a id="details"></a>');
    expect(await verify()).toMatchObject({
      overallStatus: 'WARN', staticChecks: { incompleteReason: 'HTML_LINK_CHECK_INCOMPLETE', brokenLinks: [] },
    });
  });
});
