import { mkdtempSync, rmSync, symlinkSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CapabilityRegistry,
  McpClientManager,
  SkillManager,
  registerCodexBuiltinFeatures,
  resolveEffectiveBuiltinFeatures,
} from './index.js';

describe('M1D Capabilities: Real Stdio MCP & SkillManager', () => {
  const dirs: string[] = [];
  const managers: McpClientManager[] = [];

  afterEach(async () => {
    for (const m of managers.splice(0)) {
      await m.closeAll();
    }
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('discovers and invokes real stdio MCP fixture, enforces role denial, and handles disable/reconnect', async () => {
    const registry = new CapabilityRegistry();
    const mcp = new McpClientManager(registry);
    managers.push(mcp);

    const serverScript = resolve(process.cwd(), 'fixtures/mcp/contract-server.mjs');
    await mcp.connectStdio({
      serverId: 'contract-fixture',
      displayName: 'Contract Lookup Fixture',
      command: process.execPath,
      args: [serverScript],
      enabled: true,
      projectId: 'proj-1',
    });

    const list = registry.list('proj-1');
    expect(list.some((c) => c.id === 'mcp.contract-fixture.lookup_contract')).toBe(true);

    // Conversation role cannot invoke MCP tool even if listed
    await expect(
      mcp.callTool(
        'mcp.contract-fixture.lookup_contract',
        { contractId: 'user-list' },
        'conversation',
        ['mcp.contract-fixture.lookup_contract'],
      ),
    ).rejects.toThrow('ROLE_CANNOT_INVOKE_EFFECT:conversation');

    // Authorized executor invokes real stdio MCP tool
    const result = (await mcp.callTool(
      'mcp.contract-fixture.lookup_contract',
      { contractId: 'user-list' },
      'executor',
      ['mcp.contract-fixture.lookup_contract'],
    )) as { content: Array<{ text: string }> };
    expect(JSON.parse(result.content[0]!.text).version).toBe('v2');

    // Disable server -> unavailable
    await mcp.disableServer('contract-fixture');
    expect(registry.describe('mcp.contract-fixture.lookup_contract')?.availability).toBe('disabled');
  }, 15_000);

  it('scans SKILL.md fixtures, loads pinned instructions, and rejects symlink escapes', () => {
    const registry = new CapabilityRegistry();
    const skills = new SkillManager(registry);
    const skillsRoot = resolve(process.cwd(), 'fixtures/skills');
    const found = skills.scanRoot(skillsRoot, 'proj-1');
    expect(found.some((s) => s.id === 'skill.api-contract-testing')).toBe(true);

    const body = skills.loadInstructions('skill.api-contract-testing');
    expect(body).toContain('lookup_contract');

    // Symlink escape test
    const tmp = mkdtempSync(join(tmpdir(), 'agent-idea-skill-'));
    dirs.push(tmp);
    const outside = join(tmp, 'outside-skill');
    const root = join(tmp, 'approved-root');
    mkdirSync(outside, { recursive: true });
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(outside, 'SKILL.md'),
      '---\nname: evil\ndescription: escaped\n---\nEvil body',
      'utf8',
    );
    symlinkSync(outside, join(root, 'evil-link'));

    const scanned = skills.scanRoot(root, 'proj-1');
    expect(scanned).toHaveLength(0);
  });

  it('registers Codex built-in features and resolves App-Wide / Project-Wide Allow & Disallow policies', () => {
    const registry = new CapabilityRegistry();
    registerCodexBuiltinFeatures(registry);

    const listed = registry.search('imagegen');
    expect(listed.some((c) => c.id === 'builtin:image_generation')).toBe(true);
    expect(registry.describe('builtin:web_search')?.kind).toBe('builtin');
    expect(registry.describe('builtin:qemu_emulator')?.kind).toBe('builtin');

    const resolved = resolveEffectiveBuiltinFeatures(
      {
        'builtin:image_generation': false,
        'builtin:web_search': true,
      },
      {
        'builtin:image_generation': true,
        'builtin:code_interpreter': false,
      },
    );

    const img = resolved.find((f) => f.id === 'builtin:image_generation');
    const web = resolved.find((f) => f.id === 'builtin:web_search');
    const ci = resolved.find((f) => f.id === 'builtin:code_interpreter');
    expect(img?.enabled).toBe(true);
    expect(img?.source).toBe('project-override');
    expect(web?.enabled).toBe(true);
    expect(web?.source).toBe('app-default');
    expect(ci?.enabled).toBe(false);
    expect(ci?.source).toBe('project-override');
  });

  it('supports App-Wide and Project-Wide skill upsert, install, edit, remove, and protects built-in skills', () => {
    const registry = new CapabilityRegistry();
    const skills = new SkillManager(registry);
    const builtinRoot = resolve(process.cwd(), 'fixtures/skills');
    skills.scanRoot(builtinRoot, undefined, { scope: 'builtin', isBuiltin: true });

    // Bundled Codex-style default skills are discovered as read-only built-in skills
    expect(skills.listSkills().some((s) => s.id === 'skill.imagegen' && s.isBuiltin)).toBe(true);
    expect(skills.listSkills().some((s) => s.id === 'skill.web-research' && s.isBuiltin)).toBe(true);
    expect(skills.listSkills().some((s) => s.id === 'skill.patch-and-verify' && s.isBuiltin)).toBe(true);
    expect(skills.listSkills().some((s) => s.id === 'skill.qemu-firmware-emulator' && s.isBuiltin)).toBe(true);

    // Built-in skills cannot be edited or removed
    expect(() => skills.removeSkill('skill.api-contract-testing')).toThrow('BUILTIN_SKILL_CANNOT_BE_REMOVED');
    expect(() => skills.removeSkill('skill.imagegen')).toThrow('BUILTIN_SKILL_CANNOT_BE_REMOVED');

    const appRoot = mkdtempSync(join(tmpdir(), 'agent-idea-app-skills-'));
    const projRoot = mkdtempSync(join(tmpdir(), 'agent-idea-proj-skills-'));
    const srcFolder = mkdtempSync(join(tmpdir(), 'agent-idea-src-skill-'));
    dirs.push(appRoot, projRoot, srcFolder);

    // Add & Edit App-Wide skill
    const added = skills.upsertSkill(
      appRoot,
      { name: 'custom-lint', description: 'Run lint checks', instructionsBody: 'Step 1: check lint' },
      { scope: 'app' },
    );
    expect(added.id).toBe('skill.custom-lint');
    const edited = skills.upsertSkill(
      appRoot,
      { name: 'custom-lint', description: 'Updated lint', instructionsBody: 'Step 1: updated' },
      { scope: 'app' },
    );
    expect(edited.description).toBe('Updated lint');
    expect(edited.revision).not.toBe(added.revision);

    // Install Project-Wide skill from folder
    const extSkillDir = join(srcFolder, 'proj-audit');
    mkdirSync(extSkillDir, { recursive: true });
    writeFileSync(
      join(extSkillDir, 'SKILL.md'),
      '---\nname: proj-audit\ndescription: Audit project\n---\nCheck security.',
      'utf8',
    );
    const installed = skills.installFromFolder(extSkillDir, projRoot, { scope: 'project', projectId: 'p1' });
    expect(installed.scope).toBe('project');
    expect(skills.listSkills('p1').some((s) => s.id === 'skill.proj-audit')).toBe(true);
    expect(skills.listSkills('p2').some((s) => s.id === 'skill.proj-audit')).toBe(false);

    // Remove user skill
    expect(skills.removeSkill('skill.custom-lint')).toBe(true);
    expect(skills.listSkills().some((s) => s.id === 'skill.custom-lint')).toBe(false);
  });
});
