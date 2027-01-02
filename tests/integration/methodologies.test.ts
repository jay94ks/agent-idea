import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { TurnDice } from '../../apps/backend/src/dice.js';
import { CapabilityRegistry, MethodologyManager, SkillManager } from '@agent-idea/capabilities';
import { RealClock } from '@agent-idea/contracts';
import { composeRolePrompt } from '@agent-idea/model-openai';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, RecoveryManager } from '@agent-idea/runtime';
import { ToolGateway } from '@agent-idea/workspace';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { executeLiveToolCall } from '../../apps/backend/src/live-tool-runner.js';

const pairedDomains = [
  'dice',
  'wsl-windows',
  'scientific-reasoning',
  'simulation-modeling',
  'scientific-visualization',
  'research-synthesis',
  'related-concepts',
  'inductive-reasoning',
  'software-engineering-reasoning',
  'algorithmic-thinking',
  'state-machines',
  'chemistry',
  'physics',
  'biology',
  'music',
  'sound-effects',
  'character-modeling',
  'illustration',
  'concept-design',
  'world-engine',
];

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

describe('Problem-Solving Methodologies (Linked Docs, App/Project Inheritance & Read-Only Agent Access)', () => {
  it('scans bundled fixture methodologies with linked example docs/files, detects broken links, and blocks symlink/path escapes', () => {
    const registry = new CapabilityRegistry();
    const mgr = new MethodologyManager(registry);
    const builtinRoot = resolve(process.cwd(), 'fixtures/methodologies');
    const found = mgr.scanRoot(builtinRoot, undefined, { scope: 'builtin', isBuiltin: true });
    const expectedIds = [
      ...pairedDomains.map(id => 'methodology.' + id),
      'methodology.problem-framing-and-decomposition',
      'methodology.hypothesis-driven-debugging',
      'methodology.software-engineering-delivery',
      'methodology.game-development-production',
      'methodology.game-content-planning',
      'methodology.game-character-motion',
      'methodology.game-ui',
      'methodology.3d-renderer-architecture',
      'methodology.3d-game-shading',
      'methodology.photorealistic-graphics-pbr',
      'methodology.rendering-techniques-and-optimization',
      'methodology.stylized-and-visual-expression-techniques',
      'methodology.image-generation-composition-and-expression',
    ];
    expect(found.map(pkg => pkg.id).sort()).toEqual([...expectedIds].sort());
    for (const id of expectedIds) {
      const pkg = mgr.resolvePackage(id);
      expect(pkg, `Missing ${id}`).toBeDefined();
      expect(pkg!.files.some((f) => f.relPath === 'METHODOLOGY.md')).toBe(true);
      expect(pkg!.files.some((f) => f.kind === 'example-doc')).toBe(true);
      expect(pkg!.files.some((f) => f.kind === 'example-file')).toBe(true);
      expect(pkg!.links.length).toBeGreaterThanOrEqual(2);
      const broken = pkg!.links.filter((l) => !l.exists);
      expect(broken, `Broken links in ${id}: ${JSON.stringify(broken)}`).toHaveLength(0);
    }

    // ToolGateway read-only methodology filesystem mediation
    const gw = new ToolGateway();
    const pbrPkg = mgr.resolvePackage('methodology.photorealistic-graphics-pbr')!;
    const approvedGrant = {
      projectId: 'p-gw',
      role: 'executor' as const,
      executionMode: 'RESTRICTED' as const,
      workspaceRoot: builtinRoot,
      readOnlyMethodologyRoots: mgr.getApprovedMethodologyRoots(),
      writable: false,
      fenceValid: true,
    };
    expect(gw.readMethodologyFile(approvedGrant, pbrPkg.rootDir, 'files/pbr-ggx-shader.glsl')).toContain('D_GGX');
    expect(mgr.readDocument(pbrPkg.id, 'examples/pbr-to-anime.md').outboundLinks
      .some(link => link.targetPath === 'files/pbr-ggx-shader.glsl' && link.exists)).toBe(true);
    const renderer = mgr.resolvePackage('methodology.3d-renderer-architecture')!;
    const nativeChecks = mgr.readDocument(renderer.id, 'METHODOLOGY.md').outboundLinks
      .find(link => link.targetPath === 'examples/vulkan-checks.md' && link.exists);
    expect(nativeChecks).toBeDefined();
    const godot = gw.readMethodologyFile({ ...approvedGrant, role: 'reviewer' }, renderer.rootDir, nativeChecks!.targetPath);
    for (const marker of ['--headless', '--rendering-driver vulkan', 'SCRIPT ERROR', 'stderr', 'PackedScene']) {
      expect(godot).toContain(marker);
    }
    const journal = mgr.readDocument('methodology.research-synthesis', 'METHODOLOGY.md');
    expect(journal.outboundLinks.some(link =>
      link.targetPath === 'examples/research-log.md' && link.exists)).toBe(true);
    const hud = mgr.resolvePackage('methodology.game-ui')!;
    const matrix = JSON.parse(gw.readMethodologyFile(approvedGrant, hud.rootDir, 'files/hud-checks.json'));
    expect(matrix.tests).toContainEqual(expect.objectContaining({ action: expect.stringContaining('nameplate and clue') }));
    for (const row of matrix.tests) {
      expect(row).toMatchObject({ observed: null, evidence: null, status: 'NOT RUN' });
    }
    expect(gw.readMethodologyFile(approvedGrant, hud.rootDir, 'examples/board-and-duel.md')).toContain('E5');
    expect(() => gw.readMethodologyFile({ ...approvedGrant, readOnlyMethodologyRoots: [] }, hud.rootDir,
      'files/hud-checks.json')).toThrow('METHODOLOGY_ROOT_NOT_APPROVED');
    const content = mgr.resolvePackage('methodology.game-content-planning')!;
    const character = mgr.resolvePackage('methodology.game-character-motion')!;
    const motion = JSON.parse(gw.readMethodologyFile(approvedGrant, character.rootDir, 'files/motion-cases.json'));
    const impact = motion.cases.find((c: { id: string }) => c.id === 'loss');
    expect(impact).toMatchObject({ pieces: 16, interior: 'red', expectedPicks: motion.board.rows * motion.board.cols });
    const turn = motion.cases.find((c: { id: string }) => c.id === 'wrap');
    const delta = (turn.toDegrees - turn.fromDegrees) * Math.PI / 180;
    expect(Math.atan2(Math.sin(delta), Math.cos(delta)) * 180 / Math.PI).toBeCloseTo(turn.expectedDeltaDegrees);
    const brief = JSON.parse(gw.readMethodologyFile(approvedGrant, content.rootDir, 'files/first-survey.json'));
    for (const t of brief.traces) {
      const eligible = t.terminal === brief.reward.condition &&
        t.flaggedMines >= brief.reward.minimumDistinctFlaggedMinesAtFinish;
      expect(t.badges).toBe(eligible ? 1 : 0);
      expect(t.badges).toBeLessThanOrEqual(brief.reward.maximumBadgesPerRound);
    }
    const shading = mgr.resolvePackage('methodology.3d-game-shading')!;
    expect(shading.links.filter(link => link.fromPath === 'METHODOLOGY.md').map(link => link.toPath)).toEqual(
      expect.arrayContaining(['examples/material-comparison.md', 'examples/miner-shading.md', 'files/game-shading.glsl']),
    );
    expect(gw.readMethodologyFile(approvedGrant, shading.rootDir, 'files/game-shading.glsl')).toContain('gameToon');
    expect(() => gw.readMethodologyFile(approvedGrant, pbrPkg.rootDir, '../secret.md')).toThrow();
    expect(() =>
      gw.readMethodologyFile({ ...approvedGrant, readOnlyMethodologyRoots: [] }, pbrPkg.rootDir, 'METHODOLOGY.md'),
    ).toThrow('METHODOLOGY_ROOT_NOT_APPROVED');

    const framing = mgr.resolvePackage('methodology.problem-framing-and-decomposition')!;
    expect(framing.files.map((f) => f.relPath)).toEqual(
      expect.arrayContaining([
        'METHODOLOGY.md',
        'examples/problem-statement.md',
        'examples/dag-plan-example.md',
        'files/acceptance-matrix.json',
      ]),
    );
    expect(framing.links.some((l) => l.fromPath === 'METHODOLOGY.md' && l.toPath === 'examples/problem-statement.md' && l.exists)).toBe(true);
    expect(framing.links.some((l) => l.fromPath === 'examples/dag-plan-example.md' && l.toPath === 'files/acceptance-matrix.json' && l.exists)).toBe(true);
    expect(framing.links.every((l) => l.exists)).toBe(true);

    const doc = mgr.readDocument('methodology.problem-framing-and-decomposition', 'examples/problem-statement.md');
    expect(doc.outboundLinks.some((l) => l.targetPath === 'examples/dag-plan-example.md' && l.exists)).toBe(true);
    expect(() => mgr.readDocument('methodology.problem-framing-and-decomposition', '../secret.md')).toThrow('METHODOLOGY_PATH_TRAVERSAL_BLOCKED');

    // Broken link detection + symlink escape rejection
    const tmp = makeTempDir('agent-idea-meth-sec-');
    const approved = join(tmp, 'approved');
    const outside = join(tmp, 'outside');
    mkdirSync(approved, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(
      join(outside, 'METHODOLOGY.md'),
      '---\nname: evil-link\ntitle: Evil\ndescription: escaped\n---\nBody',
      'utf8',
    );
    symlinkSync(outside, join(approved, 'evil-link'));
    const pkgDir = join(approved, 'broken-demo');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'METHODOLOGY.md'),
      '---\nname: broken-demo\ntitle: Broken Demo\ndescription: has missing link\n---\nSee [Missing](./examples/missing.md)\n',
      'utf8',
    );
    const scanned = mgr.scanRoot(approved, undefined, { scope: 'app', isBuiltin: false });
    expect(scanned.some((m) => m.slug === 'evil-link')).toBe(false);
    const brokenPkg = scanned.find((m) => m.slug === 'broken-demo')!;
    expect(brokenPkg.links).toEqual([
      { fromPath: 'METHODOLOGY.md', label: 'Missing', toPath: 'examples/missing.md', exists: false },
    ]);

    // Cannot overwrite or delete builtin in app scope
    expect(() => mgr.removeMethodology('methodology.hypothesis-driven-debugging', { scope: 'app' })).toThrow(
      'BUILTIN_METHODOLOGY_CANNOT_BE_REMOVED',
    );
  });

  it('supports App-Wide creation, Project-Wide inheritance & override, fallback on removal, and agent tool reading', async () => {
    const appDataRoot = makeTempDir('agent-idea-meth-ipc-');
    const projDir = makeTempDir('agent-idea-meth-proj-');
    mkdirSync(projDir, { recursive: true });

    const h1 = new BackendIpcHandler(appDataRoot);
    await h1.handle({
      id: 'op-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-m',
      name: 'meth-demo',
      targetDir: projDir,
    });

    // Create App-Wide methodology with linked doc & file
    const upApp = await h1.handle({
      id: 'up-app',
      type: 'METHODOLOGY_UPSERT',
      scope: 'app',
      name: 'spec-first',
      title: 'Spec-First Design',
      description: 'Write specs before code',
      tags: ['design', 'spec'],
      recommendedRoles: ['coordinator', 'executor'],
      body: '# Spec-First\n\nSee [Spec Example](./examples/spec-example.md) and [Checklist JSON](./files/spec-check.json).',
      linkedFiles: [
        { relPath: 'examples/spec-example.md', content: '# Example\nBack to [Entry](../METHODOLOGY.md).' },
        { relPath: 'files/spec-check.json', content: '{"required":["goal","tests"]}' },
      ],
    });
    expect(upApp.ok).toBe(true);

    // Project automatically inherits App-Wide methodology & policy
    const listProj1 = await h1.handle({ id: 'lp-1', type: 'METHODOLOGY_LIST', projectId: 'proj-m' });
    const projList1 = (listProj1.data as { methodologies: Array<{ id: string; scope: string; enabled: boolean; policySource: string; title: string; overridesApp?: boolean }> }).methodologies;
    const inherited = projList1.find((m) => m.id === 'methodology.spec-first')!;
    expect(inherited).toBeDefined();
    expect(inherited.scope).toBe('app');
    expect(inherited.enabled).toBe(true);
    expect(inherited.policySource).toBe('app-default');
    expect(inherited.overridesApp).toBe(false);

    // App-Wide policy disable cascades to inheriting project
    await h1.handle({
      id: 'app-dis',
      type: 'SET_APP_SETTINGS',
      enabledMethodologies: { 'methodology.spec-first': false },
    });
    const listProj2 = await h1.handle({ id: 'lp-2', type: 'METHODOLOGY_LIST', projectId: 'proj-m' });
    const disEntry = (listProj2.data as { methodologies: Array<{ id: string; enabled: boolean; policySource: string }> }).methodologies.find(
      (m) => m.id === 'methodology.spec-first',
    )!;
    expect(disEntry.enabled).toBe(false);
    expect(disEntry.policySource).toBe('app-default');

    // Project overrides policy to ALLOW
    await h1.handle({
      id: 'proj-ov',
      type: 'SET_PROJECT_SETTINGS',
      projectId: 'proj-m',
      enabledMethodologies: { 'methodology.spec-first': true },
    });
    const listProj3 = await h1.handle({ id: 'lp-3', type: 'METHODOLOGY_LIST', projectId: 'proj-m' });
    const ovEntry = (listProj3.data as { methodologies: Array<{ id: string; enabled: boolean; policySource: string }> }).methodologies.find(
      (m) => m.id === 'methodology.spec-first',
    )!;
    expect(ovEntry.enabled).toBe(true);
    expect(ovEntry.policySource).toBe('project-override');

    // Project overrides content (shadows app slug)
    await h1.handle({
      id: 'up-proj',
      type: 'METHODOLOGY_UPSERT',
      scope: 'project',
      projectId: 'proj-m',
      name: 'spec-first',
      title: 'Project Spec-First Override',
      description: 'Customized for proj-m',
      body: '# Project Custom Spec-First',
    });
    const rdOverride = await h1.handle({
      id: 'rd-ov',
      type: 'METHODOLOGY_READ_FILE',
      projectId: 'proj-m',
      methodologyId: 'methodology.spec-first',
      relPath: 'METHODOLOGY.md',
    });
    expect((rdOverride.data as { content: string; scope: string }).scope).toBe('project');
    expect((rdOverride.data as { content: string }).content).toContain('Project Custom Spec-First');

    // Remove project content override -> falls back cleanly to App-Wide methodology
    await h1.handle({
      id: 'rm-proj',
      type: 'METHODOLOGY_REMOVE',
      scope: 'project',
      projectId: 'proj-m',
      methodologyId: 'methodology.spec-first',
    });
    const rdFallback = await h1.handle({
      id: 'rd-fb',
      type: 'METHODOLOGY_READ_FILE',
      projectId: 'proj-m',
      methodologyId: 'methodology.spec-first',
      relPath: 'examples/spec-example.md',
    });
    expect((rdFallback.data as { scope: string; content: string }).scope).toBe('app');
    expect((rdFallback.data as { content: string }).content).toContain('Back to [Entry]');

    // Reset policy override to null -> inherits app setting (false) again
    await h1.handle({
      id: 'proj-rst',
      type: 'SET_PROJECT_SETTINGS',
      projectId: 'proj-m',
      enabledMethodologies: { 'methodology.spec-first': null },
    });
    h1.shutdown();

    // Verify persistence across backend restart
    const h2 = new BackendIpcHandler(appDataRoot);
    await h2.handle({ id: 're-1', type: 'PROJECT_REOPEN', projectId: 'proj-m' });
    const afterRestart = await h2.handle({ id: 'lp-4', type: 'METHODOLOGY_LIST', projectId: 'proj-m' });
    const mAfter = (afterRestart.data as { methodologies: Array<{ id: string; enabled: boolean; policySource: string }> }).methodologies.find(
      (m) => m.id === 'methodology.spec-first',
    )!;
    expect(mAfter.enabled).toBe(false);
    expect(mAfter.policySource).toBe('app-default');
    h2.shutdown();
  });

  it('exposes METHODOLOGIES_CATALOG_READONLY in stable prompt prefix and executes methodology.list / methodology.read tools', async () => {
    const p1 = composeRolePrompt({
      role: 'coordinator',
      contextEpoch: 1,
      ownershipEpoch: 1,
      generationVector: {},
      latestTurn: 'Plan the feature',
      availableMethodologies: [
        {
          id: 'methodology.z',
          title: 'Z',
          description: 'z',
          scope: 'app',
          tags: ['b', 'a'],
          recommendedRoles: ['executor'],
          revision: '1',
          entryPath: '/z',
          linkedFiles: [{ relPath: 'METHODOLOGY.md', kind: 'entry' }],
          links: [],
        },
        {
          id: 'methodology.a',
          title: 'A',
          description: 'a',
          scope: 'builtin',
          tags: ['plan'],
          recommendedRoles: ['coordinator'],
          revision: '1',
          entryPath: '/a',
          linkedFiles: [{ relPath: 'METHODOLOGY.md', kind: 'entry' }],
          links: [],
        },
      ],
    });
    const p2 = composeRolePrompt({
      role: 'coordinator',
      contextEpoch: 2,
      ownershipEpoch: 1,
      generationVector: {},
      latestTurn: 'Different turn',
      availableMethodologies: [
        {
          id: 'methodology.a',
          title: 'A',
          description: 'a',
          scope: 'builtin',
          tags: ['plan'],
          recommendedRoles: ['coordinator'],
          revision: '1',
          entryPath: '/a',
          linkedFiles: [{ relPath: 'METHODOLOGY.md', kind: 'entry' }],
          links: [],
        },
        {
          id: 'methodology.z',
          title: 'Z',
          description: 'z',
          scope: 'app',
          tags: ['a', 'b'],
          recommendedRoles: ['executor'],
          revision: '1',
          entryPath: '/z',
          linkedFiles: [{ relPath: 'METHODOLOGY.md', kind: 'entry' }],
          links: [],
        },
      ],
    });
    expect(p1.instructions).toContain('[04] TOOLING_AND_ACCESS_RULES');
    expect(p1.instructions).toContain('Read-Only Methodologies Filesystem');
    expect(p1.instructions).toContain('METHODOLOGIES_CATALOG_READONLY');
    const index = p1.suffixMessages[0];
    expect(index?.role).toBe('user');
    expect(index?.content).toContain('"fileCount":1');
    expect(index?.content).not.toContain('"linkedFiles"');
    expect(p1.instructions).not.toContain('"fileCount"');
    expect(p1.manifest.specVersion).toBe('2.1');
    expect(p1.manifest.stablePrefixHash).toBe(p2.manifest.stablePrefixHash);
    expect(p1.tools.some((t) => t.name === 'methodology.list')).toBe(true);
    expect(p1.tools.some((t) => t.name === 'methodology.read')).toBe(true);

    // Live tool runner test
    const dbDir = makeTempDir('agent-idea-meth-tool-');
    const registry = new CapabilityRegistry();
    const skillManager = new SkillManager(registry);
    const methodologyManager = new MethodologyManager(registry);
    methodologyManager.scanRoot(resolve(process.cwd(), 'fixtures/methodologies'), undefined, {
      scope: 'builtin',
      isBuiltin: true,
    });
    const store = new SqliteStore(join(dbDir, 'rt.sqlite'));
    const clock = new RealClock();
    const persistence = new PersistenceWorker(store, clock);
    const runtime = RecoveryManager.recover(
      'p-mt',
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
    const enabled = methodologyManager.listMethodologies('p-mt');
    skillManager.scanRoot(resolve(process.cwd(), 'fixtures/skills'), undefined, { scope: 'builtin', isBuiltin: true });
    for (const domain of pairedDomains) {
      const skillId = 'skill.' + domain;
      const methodologyId = 'methodology.' + domain;
      const context = { projectId: 'p-mt', sessionId: 'exec-1', role: 'executor' as const,
        workspaceRoot: dbDir, effectiveMode: 'RESTRICTED' as const, runtime, registry, skillManager, methodologyManager, clock };
      const read = (name: string, parsedArguments: Record<string, string>, granted = true) => executeLiveToolCall(
        { ...context, skillAllowed: id => granted && id === skillId, listEnabledMethodologies: () => granted ? enabled : [] },
        { callId: domain + '-' + name, name, argumentsJson: JSON.stringify(parsedArguments), parsedArguments },
      );
      const skill = await read('skills.read', { skillId });
      expect(skill.ok, skillId).toBe(true);
      expect(skill.output).toContain(methodologyId);
      expect((await read('skills.read', { skillId }, false)).ok).toBe(false);
      const method = await read('methodology.read', { methodologyId });
      expect(method.ok, methodologyId).toBe(true);
      expect((await read('methodology.read', { methodologyId: domain })).output).toEqual(method.output);
      expect((await read('methodology.read', { methodologyId: domain }, false)).ok).toBe(false);
      const relPath = 'files/verification.json';
      expect(JSON.parse(method.output).content).toContain(relPath);
      if (domain === 'simulation-modeling' || domain === 'scientific-visualization') {
        const example = { methodologyId, relPath: 'examples/case.md' };
        expect((await read('methodology.read', example)).ok).toBe(true);
        expect((await read('methodology.read', example, false)).ok).toBe(false);
      }
      const file = await read('methodology.read', { methodologyId, relPath });
      expect(JSON.parse(JSON.parse(file.output).content)).toMatchObject({ domain, status: 'NOT RUN', observed: null });
      if (domain === 'dice') {
        const pick = vi.fn(() => 2);
        const dice = new TurnDice(pick);
        const roll = (table: object, granted = true, role: 'executor' | 'reviewer' = 'executor') =>
          executeLiveToolCall({ ...context, role, dice, offeredTools: new Set(['dice.roll']),
            skillAllowed: () => granted, listEnabledMethodologies: () => enabled },
          { callId: 'roll', name: 'dice.roll', parsedArguments: table, argumentsJson: JSON.stringify(table) });
        const { replay } = JSON.parse(JSON.parse(file.output).content);
        for (const record of replay) {
          const table = { decision: record.decision, faces: record.faces };
          expect((await roll(table, false)).ok).toBe(false);
          expect((await roll(table, true, 'reviewer')).ok).toBe(false);
          expect((await roll({ ...table, face: 3 })).ok).toBe(false);
          expect(JSON.parse((await roll(table)).output)).toEqual({ ...record, replay: false });
          expect(JSON.parse((await roll(table)).output)).toEqual({ ...record, replay: true });
          expect((await roll({ ...table, faces: ['replacement', 'other'] })).ok).toBe(false);
        }
        expect(pick).toHaveBeenCalledTimes(2);
        expect(pick).toHaveBeenCalledWith(3);
      }
      expect((await read('methodology.read', { methodologyId, relPath }, false)).ok).toBe(false);
    }

    const lsRes = await executeLiveToolCall(
      {
        projectId: 'p-mt',
        sessionId: 'coord-1',
        role: 'coordinator',
        workspaceRoot: dbDir,
        effectiveMode: 'RESTRICTED',
        runtime,
        registry,
        skillManager,
        methodologyManager,
        listEnabledMethodologies: () => enabled,
        clock,
      },
      { callId: 'c1', name: 'methodology.list', argumentsJson: '{}', parsedArguments: { tag: 'debugging' } },
    );
    expect(lsRes.ok).toBe(true);
    expect(JSON.parse(lsRes.output)).toHaveLength(1);

    const rdRes = await executeLiveToolCall(
      {
        projectId: 'p-mt',
        sessionId: 'coord-1',
        role: 'coordinator',
        workspaceRoot: dbDir,
        effectiveMode: 'RESTRICTED',
        runtime,
        registry,
        skillManager,
        methodologyManager,
        listEnabledMethodologies: () => enabled,
        clock,
      },
      {
        callId: 'c2',
        name: 'methodology.read',
        argumentsJson: '{}',
        parsedArguments: {
          methodologyId: 'methodology.hypothesis-driven-debugging',
          relPath: 'files/repro-template.test.mjs',
        },
      },
    );
    expect(rdRes.ok).toBe(true);
    expect(JSON.parse(rdRes.output).content).toContain('reproduceIssue');
    persistence.flush();
    store.close();
  });
});
