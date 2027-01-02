import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolGateway } from '@agent-idea/workspace';
import {
  discoverDeliverables, verifyDeliverable, type VerifyDeliverableOptions,
} from '../../apps/backend/src/deliverable-verifier.js';

const roots: string[] = [];
const project = 'godot/project.godot';
const config = (scene = 'res://main.tscn') =>
  'config_version=5\n[application]\nrun/main_scene="' + scene + '"\n';
const scene = '[gd_scene load_steps=2 format=3]\n[node name="Descent" type="Node3D"]\n';
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'godot-check-'));
  roots.push(root);
  const gateway = new ToolGateway();
  const browser = vi.fn(async () => ({
    status: 'PASS' as const, consoleErrors: [], pageErrors: [], assertionResults: [],
  }));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write('black-hole.html', '<!doctype html><article id="report">Report</article>');
  write(project, config());
  write('godot/main.tscn', scene);
  const readGrant = {
    role: 'reviewer' as const, executionMode: 'RESTRICTED' as const,
    workspaceRoot: root, writable: false, fenceValid: true,
  };
  const verify = (options: VerifyDeliverableOptions = {}) => verifyDeliverable(gateway, root, options, {
    effectiveMode: 'RESTRICTED', readGrant, writeGrant: { ...readGrant, writable: true },
    now: 1000, hostBrowserVerify: browser,
  });
  return { root, write, gateway, browser, readGrant, verify };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Mixed web and Godot deliverables', () => {
  it('retains the HTML preview but checks only the Godot sources for the default desktop target', async () => {
    const { root, write, verify, browser } = fixture();
    write('godot/.godot/imported/model.bin', 'engine cache');
    write('README.md', '[unrelated](missing.md)');
    write('package.json', '{"scripts":{"test":"node unrelated.js"}}');
    const discovery = discoverDeliverables(root);
    expect(discovery).toMatchObject({
      primaryProfile: 'desktop-gui', suggestedEntry: 'black-hole.html', entries: ['black-hole.html'],
      suggestedVerificationEntry: project,
    });
    expect(discovery.targets).toContainEqual(expect.objectContaining({ path: project, language: 'godot' }));
    for (const options of [{}, { profile: 'desktop-gui' as const }]) {
      const result = await verify(options);
      expect(result).toMatchObject({
        profile: 'desktop-gui', entryPath: project, overallStatus: 'WARN',
        staticChecks: {
          incompleteReason: 'GODOT_RUNTIME_NOT_VERIFIED', checkedFilesCount: 2,
          godot: { projectPath: project, mainScenePath: 'godot/main.tscn', sourceStatus: 'FOUND',
            runtime: 'NOT_RUN', projectSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
            mainSceneSha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
        },
      });
      expect(result.browserRun).toBeUndefined();
      expect(result.testRun).toBeUndefined();
    }
    expect(browser).not.toHaveBeenCalled();
  });

  it('labels an explicitly selected HTML entry as web and retains browser and document checks', async () => {
    const { verify, browser, write } = fixture();
    write(project, config('res://missing.tscn'));
    write('notes.md', '[missing](missing.md)');
    for (const options of [{ profile: 'web' as const }, { entryPath: 'black-hole.html', profile: 'desktop-gui' as const }]) {
      const result = await verify(options);
      expect(result).toMatchObject({ profile: 'web', entryPath: 'black-hole.html', overallStatus: 'PASS' });
      expect(result.staticChecks.godot).toBeUndefined();
    }
    expect(browser).toHaveBeenCalledTimes(2);
    expect(await verify({ entryPath: 'notes.md', profile: 'docs-assets' })).toMatchObject({
      overallStatus: 'FAIL', staticChecks: { brokenLinks: [{ file: 'notes.md', target: 'missing.md' }] },
    });
    expect(await verify({ entryPath: project })).toMatchObject({
      overallStatus: 'FAIL', staticChecks: { godot: { runtime: 'NOT_RUN', reason: 'GODOT_SCENE_UNREADABLE' } },
    });
  });

  it('requires selection among multiple child projects and honors an explicit project or root', async () => {
    const { write, verify, browser } = fixture();
    write('other/project.godot', config('res://scenes/첫 장면.tscn'));
    write('other/scenes/첫 장면.tscn', scene);
    expect(await verify()).toMatchObject({
      overallStatus: 'WARN', staticChecks: { incompleteReason: 'GODOT_PROJECT_SELECTION_REQUIRED' },
    });
    const selected = await verify({ entryPath: 'other/project.godot' });
    expect(selected.staticChecks.godot?.mainScenePath).toBe('other/scenes/첫 장면.tscn');
    write('project.godot', config('uid://abc123'));
    expect(await verify()).toMatchObject({
      overallStatus: 'WARN', entryPath: 'project.godot',
      staticChecks: { godot: { sourceStatus: 'UNRESOLVED', runtime: 'NOT_RUN' } },
    });
    expect(browser).not.toHaveBeenCalled();
  });

  it('rejects out-of-project paths, malformed scene data, missing settings and stale grants', async () => {
    const { write, verify, gateway, readGrant } = fixture();
    write('main.tscn', scene);
    const reads = vi.spyOn(gateway, 'readWorkspaceBytes');
    for (const invalid of ['res://../main.tscn', 'res://.agent-idea/main.tscn', 'user://main.tscn', 'res:///main.tscn']) {
      write(project, config(invalid));
      expect((await verify()).overallStatus).toBe('FAIL');
    }
    expect(reads.mock.calls.every(([, file]) => file === project)).toBe(true);
    write(project, '[editor]\nrun/main_scene="res://main.tscn"');
    expect((await verify()).overallStatus).toBe('FAIL');
    write(project, config());
    write('godot/main.tscn', '<h1>HTML</h1>');
    expect((await verify()).overallStatus).toBe('FAIL');
    write('godot/main.tscn', scene);
    readGrant.fenceValid = false;
    expect((await verify()).overallStatus).toBe('FAIL');
  });

  it('blocks a linked resource directory even when it points to an existing scene in the workspace', async () => {
    const { write, root, verify } = fixture();
    write('sibling/main.tscn', scene);
    symlinkSync(join(root, 'sibling'), join(root, 'godot', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    write(project, config('res://linked/main.tscn'));
    expect((await verify()).overallStatus).toBe('FAIL');
  });
});
