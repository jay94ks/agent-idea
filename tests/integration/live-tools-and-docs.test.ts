import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { BATCH_LIMIT, captureBatch, modelReader } from '../../apps/backend/src/chat-attachments.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { CODEX_BUILTIN_FEATURES, CapabilityRegistry, SkillManager, registerCodexBuiltinFeatures } from '@agent-idea/capabilities';
import { FakeClock } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, ProjectRuntime } from '@agent-idea/runtime';
import { ToolGateway } from '@agent-idea/workspace';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { reviewDocuments, specificationEvidence } from '../../apps/backend/src/assignment-documents.js';
import { executeLiveToolCall } from '../../apps/backend/src/live-tool-runner.js';
import { canCloseChecklist, changedRequests, currentTargets, executorReminder, handoffPath, hasSourceEdit, intakeEvidence, missingRevisionPlans, needsIntakeCheck } from '../../apps/backend/src/live-evidence.js';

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

describe('Live Tool Runner Completeness & Role-Scoped Runtime Docs', () => {
  function setupRuntime(prefix: string) {
    const dataRoot = makeTempDir(`${prefix}-data-`);
    const wsRoot = makeTempDir(`${prefix}-ws-`);
    const clock = new FakeClock(1_700_000_000_000);
    const store = new SqliteStore(join(dataRoot, 'rt.db'));
    const persistence = new PersistenceWorker(store, clock);
    const runtime = new ProjectRuntime(
      'proj-tools',
      'ep-1',
      clock,
      store,
      persistence,
      new FakeEffectAdapter(),
      {
        applicationMaxTokens: 500_000,
        safetyControlReservedTokens: 50_000,
        maxTotalConcurrency: 4,
        maxWorkConcurrency: 3,
        reservedControlPermits: 1,
        maxActiveSessions: 8,
      },
    );
    const registry = new CapabilityRegistry();
    const skillManager = new SkillManager(registry);
    return { dataRoot, wsRoot, clock, runtime, registry, skillManager };
  }

  function fixture() {
    const env = setupRuntime('agent-idea-builtins');
    const ctx = { ...env, projectId: 'proj-tools', sessionId: 'exec', role: 'executor' as const,
      workspaceRoot: env.wsRoot, effectiveMode: 'RESTRICTED' as const };
    const call = (name: string, parsedArguments: Record<string, unknown>, extra: Partial<Parameters<typeof executeLiveToolCall>[0]> = {}) =>
      executeLiveToolCall({ ...ctx, ...extra }, { name, callId: name, parsedArguments, argumentsJson: JSON.stringify(parsedArguments) });
    return { ...env, call };
  }

  it('resolves a checklist ID through its active addendum, distinguishes intake and records drift across generations', async () => {
    const { call, runtime, wsRoot } = fixture();
    const revise = (proposal: object, id: string) => call('intake.propose', { proposal },
      { role: 'conversation', intakeSource: { id, text: 'Review the current simulation' } });
    expect((await revise({ subject: 'Study the model', activity: 'INVESTIGATE' }, 'first')).ok).toBe(true);
    const item = () => Object.values(runtime.getState().checklists)[0]!;
    const evidence = () => specificationEvidence(runtime.projectId, wsRoot, [item()])[0]!;
    const original = item().activeDocumentRef!;
    const checklistId = item().id;
    expect(evidence().status).toBe('UNCONFIRMED');
    const docRef = '.agent-idea/docs/checklists/' + checklistId + '-g1.md';
    const content = '# 부록\nCompare numerical and visual results.';
    const sha256 = createHash('sha256').update(content).digest('hex');
    expect((await call('documents.write', { checklistId, docRef, content }, { role: 'coordinator', planScope: new Set() })).ok).toBe(false);
    expect((await call('documents.write', { checklistId: 'unknown', docRef, content }, { role: 'coordinator' })).ok).toBe(false);
    expect(existsSync(join(wsRoot, docRef))).toBe(false);
    expect((await call('documents.write', { checklistId, docRef, content }, { role: 'coordinator' })).ok).toBe(true);
    expect(evidence()).toMatchObject({ docRef, generation: 1, status: 'MATCH', authored: { generation: 1, sha256 }, observedSha256: sha256 });
    expect((await call('documents.read', { docRef: checklistId })).output).toBe(content);
    expect((await revise({ action: 'REVISE', checklistId, subject: 'Add a second case' }, 'next')).ok).toBe(true);
    expect(evidence()).toMatchObject({ generation: 2, status: 'EARLIER_GENERATION' });
    writeFileSync(join(wsRoot, docRef), 'external change');
    expect(evidence().status).toBe('CHANGED');
    unlinkSync(join(wsRoot, docRef));
    expect(evidence().status).toBe('UNAVAILABLE');
    expect(existsSync(join(wsRoot, original))).toBe(true);
    expect((await call('documents.read', { docRef: checklistId })).output).toContain('DOCUMENT_NOT_FOUND');
  });

  it('limits independent research comparisons to exclusive writes and never hashes a prefix', async () => {
    const { call, runtime, wsRoot } = fixture();
    const researchDocuments = new Map<string, string>();
    for (const path of ['ok.md', 'changed.md', 'missing.md', 'large.md']) {
      expect((await call('workspace.write', { path, content: 'accepted' }, { researchDocuments, assignmentCurrent: () => true })).ok).toBe(true);
    }
    writeFileSync(join(wsRoot, 'unrelated.md'), 'private');
    writeFileSync(join(wsRoot, 'changed.md'), 'private');
    writeFileSync(join(wsRoot, 'large.md'), Buffer.alloc(512 * 1024 + 1));
    unlinkSync(join(wsRoot, 'missing.md'));
    for (let n = 0; n < 13; n++) researchDocuments.set(n + '.md', 'unavailable');
    const rows = reviewDocuments(runtime.projectId, wsRoot, [{ ms: { id: 'study' }, specifications: [], researchDocuments }]);
    expect(rows).not.toMatch(/private|unrelated/);
    const [record] = JSON.parse(rows.split('\n')[1]!);
    expect(record.omitted).toBe(1);
    expect(record.exclusiveCreations.slice(0, 4).map((r: { status: string }) => r.status))
      .toEqual(['MATCH', 'CHANGED', 'UNAVAILABLE', 'UNAVAILABLE']);
  });

  it('preserves explicit research across intake and revisions without dropping implementation obligations', async () => {
    const { call, runtime, wsRoot } = fixture();
    const text = '블랙홀에 사람이 들어간다면 어떤 일이 벌어질까?\n현재 인류가 보유한 과학적 지식과 이론을 바탕으로 종합적으로 연구해줘.';
    expect(needsIntakeCheck(text)).toBe(true);
    expect(needsIntakeCheck('종합적으로 연구해줘.')).toBe(true);
    for (const question of ['블랙홀에 사람이 들어간다면 어떤 일이 벌어질까?', '이건 연구 제안서야.', '이 연구가 끝났어?', '/status 연구해줘.', 'Research results arrived.']) {
      expect(needsIntakeCheck(question)).toBe(false);
    }
    const intake = (proposal: object, id: string) => call('intake.propose', { proposal },
      { role: 'conversation', intakeSource: { id, text } });
    expect((await intake({ clauses: [
      { activity: 'INVESTIGATE', text }, { activity: 'REVIEW', text: '기존 자료 확인' },
      { activity: 'IMPLEMENT', text: '별도 도구 구현' },
    ] }, 'u1')).ok).toBe(true);
    const [study, review, code] = Object.values(runtime.getState().checklists);
    expect(study).toMatchObject({ activity: 'INVESTIGATE', requiresSourceChange: false });
    expect(review).toMatchObject({ activity: 'REVIEW', requiresSourceChange: false });
    expect(code).toMatchObject({ activity: 'IMPLEMENT', requiresSourceChange: true });
    expect(readFileSync(join(wsRoot, study!.activeDocumentRef!), 'utf8')).toContain(text);
    expect((await intake({ checklistId: study!.id, action: 'REVISE', subject: '추가 근거', originalMessage: '추가 근거' }, 'u2')).ok).toBe(true);
    expect(runtime.getState().checklists[study!.id]).toMatchObject({ activity: 'INVESTIGATE', generation: 2, requiresSourceChange: false });
    expect((await intake({ checklistId: study!.id, action: 'REVISE', activity: 'REVIEW', subject: '검토만' }, 'u3')).ok).toBe(true);
    expect(runtime.getState().checklists[study!.id]).toMatchObject({ activity: 'REVIEW', generation: 3 });
    expect((await intake({ checklistId: code!.id, activity: 'INVESTIGATE', subject: '조사도' }, 'u4')).ok).toBe(true);
    expect(runtime.getState().checklists[code!.id]).toMatchObject({ requiresSourceChange: true });
    expect(executorReminder(6, 12, false, false, 0, true)).toContain('Synthesize');
    expect(executorReminder(6, 12, false)).toContain('Verify the current result');
    expect(executorReminder(6, 12, true, false, 0, true)).toContain('Apply the assigned changes');
  });

  it('keeps the original user request through an incomplete intake and gates closure on current evidence', async () => {
    const { call, runtime, wsRoot } = fixture();
    const intakeSource = { id: 'u-7', text: '별빛 지뢰찾기 개선\n이미지 생성과 Vulkan 구현' };
    const proposal = { originalMessage: 'model echo', context: {} };
    expect((await call('intake.propose', { proposal }, { role: 'conversation', intakeSource })).ok).toBe(true);
    const [item] = Object.values(runtime.getState().checklists);
    expect(item).toMatchObject({ reasonId: 'u-7', subject: '별빛 지뢰찾기 개선', requiresSourceChange: true });
    expect(readFileSync(join(wsRoot, item!.activeDocumentRef!), 'utf8')).toContain(intakeSource.text);
    expect(JSON.parse(intakeEvidence([item!], [
      { ...intakeSource, role: 'user' }, { ...intakeSource, role: 'assistant', text: 'skip' },
      { id: 'u-8', role: 'user', text: 'unrelated' },
    ])).originalRequest).toBe(intakeSource.text);
    const ms = { id: 'm', revision: 1, state: 'SUCCEEDED' as const, dependencyIds: [], ownerCoordinatorId: 'coord',
      workGroupId: 'g', ownershipEpoch: 1, reviewVerdict: 'PASS', targetChecklistGenerations: { [item!.id]: 1 } };
    expect(hasSourceEdit([{ label: 'documents.write', status: 'done' }, { label: 'workspace.write', status: 'failed' }])).toBe(false);
    expect(hasSourceEdit([{ label: 'builtin.image_generation', status: 'done' }])).toBe(true);
    expect(canCloseChecklist(item!, [ms], false)).toBe(false);
    expect(canCloseChecklist(item!, [ms], true)).toBe(true);
    const original = Array.from({length: 12}, (_, i) => ({ ...item!, id: 'c' + i }));
    const revised = original.map(c => c.id === 'c11' ? { ...c, generation: 2, reasonId: 'u-8' } : c);
    expect(changedRequests(original, revised)).toEqual([expect.stringContaining('c11 gen=2')]);
    expect(changedRequests(original, original.slice(1))).toEqual(['c0 is no longer open']);
    const changed = revised[11]!;
    const extra = { ...changed, id: 'new-shader' };
    const scope = [...revised, extra];
    const state = { checklists: Object.fromEntries(scope.map(c => [c.id,c])),
      milestones: { stale: { ...ms, targetChecklistGenerations: { c11: 1 } },
        shader: { ...ms, state: 'PLANNED' as const, targetChecklistGenerations: { [extra.id]: 2 } } } };
    expect(missingRevisionPlans(original, scope, state)).toEqual([changed]);
    state.checklists.c11 = { ...changed, generation: 3 };
    expect(missingRevisionPlans(original, scope, state)).toEqual([]);
    state.checklists.c11 = { ...changed, state: 'CANCELLED' };
    expect(missingRevisionPlans(original, scope, state)).toEqual([]);
    expect(currentTargets(ms, { [item!.id]: item! })).toBe(true);
    expect(currentTargets(ms, { [item!.id]: { ...item!, generation: 2 } })).toBe(false);
    const stale = await call('workspace.write', { path: 'stale.txt', content: 'old' }, { assignmentCurrent: () => false });
    expect(stale.output).toContain('STALE_ASSIGNMENT');
    expect(existsSync(join(wsRoot, 'stale.txt'))).toBe(false);
    expect(canCloseChecklist({ ...item!, generation: 2 }, [ms], true)).toBe(false);
    expect(canCloseChecklist(item!, [ms, { ...ms, id: 'other', reviewVerdict: 'PARTIAL' }], true)).toBe(false);
    const draft = await call('report.submit', { report: { kind: 'INTERMEDIATE', summary: '  ' } }, { role: 'reporter' });
    expect(draft.output).toContain('REPORT_SUMMARY_REQUIRED');
    const report = { kind: 'FINAL', verdict: 'PASS', checklistIds: [item!.id] };
    expect((await call('report.submit', { report }, { role: 'reporter' })).output).toContain('REPORT_TARGET_INCOMPLETE');
    expect(runtime.getState().checklists[item!.id]!.state).toBe('NEW');
  });

  const modelBytes = Buffer.from('676c54460200000018000000040000004a534f4e7b7d2020', 'hex');
  const modelFile = { name: 'hero.glb', mimeType: 'application/octet-stream',
    dataUrl: 'data:application/octet-stream;base64,' + modelBytes.toString('base64') };

  it('keeps binary content out of prompt and history, validates entire batches and deduplicates by hash', () => {
    const dir = makeTempDir('batch-');
    const ingest = (file = modelFile) => captureBatch(dir, 'project', 'message', [file]);
    expect(() => ingest({ ...modelFile, name: '../hero.glb' })).toThrow('INVALID_ATTACHMENT_NAME');
    expect(() => ingest({ ...modelFile, dataUrl: 'data:;base64,AAAA' })).toThrow('INVALID_GLB');
    expect(() => ingest({ ...modelFile, mimeType: 'image/png', name: 'fake.png' })).toThrow('UNSUPPORTED');
    expect(() => captureBatch(dir, 'project', 'message', Array(9).fill(modelFile))).toThrow('COUNT_LIMIT');
    const [asset, ref] = captureBatch(dir, 'project', 'message', [modelFile,
      { name: 'hero.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }]);
    expect(asset?.prompt).toMatchObject({ policyAllowedForOpenAI: false, mimeType: 'model/gltf-binary' });
    expect(JSON.stringify(asset)).not.toContain(modelBytes.toString('base64'));
    expect(asset?.manifest).toMatchObject({ sourceMessageId: 'message', sizeBytes: 24, scope: 'EDITABLE_IMPORT' });
    expect(ref?.prompt.dataUrl).toMatch(/^data:image/);
    expect(ref?.manifest).not.toHaveProperty('dataUrl');
    const again = ingest()[0]!;
    expect(again.manifest.sha256).toBe(asset!.manifest.sha256);
    expect(again.manifest.id).not.toBe(asset!.manifest.id);
  });

  it('imports only the assigned immutable file across restart and rejects stale, denied and changed inputs', async () => {
    const { call, dataRoot, wsRoot, runtime } = fixture();
    const intakeSource = { id: 'u-a', text: 'Implement a walking hero' };
    await call('intake.propose', { proposal: { context: {} } }, { role: 'conversation', intakeSource });
    const [c] = Object.values(runtime.getState().checklists);
    const targets = { [c!.id]: c!.generation };
    const file = captureBatch(dataRoot, 'proj-tools', intakeSource.id, [modelFile])[0]!.manifest;
    const history = [{ ...intakeSource, role: 'user', attachments: [file] }];
    const current = () => runtime.getState().checklists;
    const reader = modelReader(dataRoot, 'proj-tools', targets, current, JSON.parse(JSON.stringify(history)))!;
    expect(modelReader(dataRoot, 'proj-tools', {}, current, history)).toBeUndefined();
    expect(modelReader(dataRoot, 'proj-tools', targets, current, [{ ...history[0]!, id: 'other' }])).toBeUndefined();
    expect(() => modelReader(dataRoot, 'other', targets, current, history)!(file.id!)).toThrow();
    const name = 'attachments.import_model';
    const args = { id: file.id, path: 'assets/hero.glb', offline: false };
    const grant = { readAssignedModel: reader };
    for (const op of ['list', 'search', 'describe']) {
      const found = await call('capabilities.' + op, { filter: 'glb', query: 'glb', id: name }, { role: 'conversation' });
      expect(found.ok).toBe(true);
      expect(found.output).toContain(name);
      expect(found.output).toContain('"callable":false');
    }
    expect((await call(name, args, { ...grant, role: 'reviewer' })).ok).toBe(false);
    expect((await call(name, args, { ...grant, offeredTools: new Set() })).ok).toBe(false);
    expect((await call(name, { ...args, path: 'assets/../hero.glb' }, grant)).ok).toBe(false);
    expect((await call(name, { ...args, id: 'other' }, grant)).ok).toBe(false);
    const result = await call(name, args, grant);
    expect(result).toMatchObject({ ok: true, sourceChanged: true });
    expect(readFileSync(join(wsRoot, args.path))).toEqual(modelBytes);
    expect((await call('workspace.read', { path: args.path })).output).toContain('LOCAL_MODEL_ASSET');
    expect((await call(name, args, grant)).sourceChanged).toBe(false);
    expect(await call(name, { id: file.id, path: args.path }, grant)).toMatchObject({ ok: true, sourceChanged: false });
    expect((await call(name, { ...args, offline: 'false' }, grant)).ok).toBe(false);
    writeFileSync(join(wsRoot, args.path), 'local changes');
    expect((await call(name, args, grant)).ok).toBe(false);
    expect(readFileSync(join(wsRoot, args.path), 'utf8')).toBe('local changes');
    const project = createHash('sha256').update('proj-tools').digest('hex');
    writeFileSync(join(dataRoot, 'chat-inputs', project, 'blobs', file.sha256!), Buffer.alloc(modelBytes.length));
    expect(() => reader(file.id!)).toThrow('MODEL_HASH_MISMATCH');
    targets[c!.id]++;
    expect(() => reader(file.id!)).toThrow('MODEL_NOT_ASSIGNED');
  });

  it('imports a native model only into a granted, unlinked child Godot project', async () => {
    const { call, wsRoot, runtime } = fixture();
    const name = 'attachments.import_model';
    const args = { id: 'assigned', path: 'godot/assets/hero.glb', offline: false };
    const grant = { readAssignedModel: () => modelBytes, assignmentCurrent: () => true, offeredTools: new Set([name]) };
    const dir = join(wsRoot, 'godot');
    const marker = join(dir, 'project.godot');
    const config = 'config_version=5\r\n\r\n[application]\r\nconfig/name="Arena"\r\n';
    const target = join(wsRoot, args.path);
    mkdirSync(dir);
    expect((await call(name, args, grant)).ok).toBe(false);
    writeFileSync(marker, 'not a project');
    expect((await call(name, args, grant)).ok).toBe(false);
    writeFileSync(marker, config);
    for (const path of ['godot/../assets/hero.glb', 'a/godot/assets/hero.glb', 'godot/assets/sub/hero.glb',
      'godot\\assets\\hero.glb', 'godot/assets/con.glb', 'godot/assets/hero.js']) {
      expect((await call(name, { ...args, path }, grant)).ok).toBe(false);
    }
    for (const offline of [true, undefined, 'false']) expect((await call(name, { ...args, offline }, grant)).ok).toBe(false);
    expect((await call(name, { id: args.id, path: args.path }, grant)).ok).toBe(false);
    for (const changes of [{ assignmentCurrent: () => false }, { offeredTools: new Set<string>() },
      { signal: AbortSignal.abort() }, { role: 'reviewer' as const }, { readAssignedModel: undefined }]) {
      expect((await call(name, args, { ...grant, ...changes })).ok).toBe(false);
    }
    const copy = join(wsRoot, 'copy');
    linkSync(marker, copy);
    expect((await call(name, args, grant)).ok).toBe(false);
    unlinkSync(copy);
    if (process.platform !== 'win32') {
      symlinkSync(dir, join(wsRoot, 'alias'));
      expect((await call(name, { ...args, path: 'alias/assets/hero.glb' }, grant)).ok).toBe(false);
      symlinkSync(wsRoot, join(dir, 'assets'));
      expect((await call(name, args, grant)).ok).toBe(false);
      unlinkSync(join(dir, 'assets'));
      expect(existsSync(join(wsRoot, 'hero.glb'))).toBe(false);
    }
    expect(existsSync(target)).toBe(false);
    const result = await call(name, args, grant);
    expect(result).toMatchObject({ ok: true, sourceChanged: true });
    expect(JSON.parse(result.output).files).toEqual([args.path]);
    expect(readFileSync(target)).toEqual(modelBytes);
    expect((await call(name, args, grant)).sourceChanged).toBe(false);
    linkSync(target, copy);
    expect((await call(name, args, grant)).ok).toBe(false);
    unlinkSync(copy);
    writeFileSync(target, 'local changes');
    expect((await call(name, args, grant)).ok).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('local changes');
    await runtime.admitStopControl('*');
    expect((await call(name, { ...args, path: 'godot/assets/other.glb' }, grant)).ok).toBe(false);
  });

  it('lets a reviewer distinguish equal-sized GLBs with the same name and JSON but different binary payloads', async () => {
    const { call, wsRoot, dataRoot } = fixture();
    const path = 'assets/hero.glb';
    mkdirSync(join(wsRoot, 'assets'));
    const model = Buffer.concat([modelBytes, Buffer.from('0400000042494e0001020304', 'hex')]);
    model.writeUInt32LE(model.length, 8);
    const expected = captureBatch(dataRoot, 'proj-tools', 'current-user-message', [{
      ...modelFile, dataUrl: 'data:application/octet-stream;base64,' + model.toString('base64'),
    }])[0]!.manifest;
    const review = async (bytes: Buffer) => {
      writeFileSync(join(wsRoot, path), bytes);
      const result = await call('workspace.read', { path }, { role: 'reviewer' });
      expect(result.ok).toBe(false);
      expect(result.output).not.toContain(bytes.toString('base64'));
      const page = JSON.parse(result.output);
      expect(page.error).toBe('LOCAL_MODEL_ASSET');
      expect(page.guidance).toContain('Name and size alone cannot establish identity');
      expect(page.guidance).toContain('current assignment');
      expect(page.metadata).toMatchObject({ sizeBytes: expected.sizeBytes, glb2Header: true });
      return page.metadata.sha256;
    };
    expect(await review(model)).toBe(expected.sha256);
    const changed = Buffer.from(model);
    changed[changed.length - 1] = 5;
    const digest = await review(changed);
    expect(digest).toBe(createHash('sha256').update(changed).digest('hex'));
    expect(digest).not.toBe(expected.sha256);
  });

  it('keeps GLB bytes local while reporting a bounded full-file digest and safe decoder hints', async () => {
    const { call, wsRoot } = fixture();
    const path = 'assets/luna.glb';
    mkdirSync(join(wsRoot, 'assets'));
    const marker = 'PRIVATE_UNTRUSTED_CONTENT';
    const manifest = JSON.stringify({
      asset: { version: '2.0', generator: marker },
      extensionsUsed: ['KHR_mesh_quantization', marker, 'EXT_meshopt_compression'],
      extensionsRequired: ['EXT_meshopt_compression'],
      images: [{ uri: marker }],
    });
    const json = Buffer.from(manifest.padEnd(Math.ceil(manifest.length / 4) * 4));
    const model = Buffer.concat([modelBytes.subarray(0, 20), json, Buffer.alloc(8 + 512 * 1024)]);
    model.writeUInt32LE(model.length, 8);
    model.writeUInt32LE(json.length, 12);
    model.writeUInt32LE(512 * 1024, 20 + json.length);
    model.write('BIN\0' + marker, 24 + json.length);
    writeFileSync(join(wsRoot, path), model);
    const read = vi.spyOn(ToolGateway.prototype, 'readWorkspaceBytes');
    try {
      for (const role of ['executor', 'reviewer'] as const) {
        const result = await call('workspace.read', { path }, { role });
        expect(result.ok).toBe(false);
        expect(JSON.parse(result.output)).toMatchObject({
          error: 'LOCAL_MODEL_ASSET',
          metadata: { sizeBytes: model.length, glb2Header: true, sha256: createHash('sha256').update(model).digest('hex'),
            declaredGeometryExtensions: expect.arrayContaining(['KHR_mesh_quantization', 'EXT_meshopt_compression']) },
          guidance: expect.stringContaining('deliverable.verify'),
        });
        expect(result.output).toContain('AgentGLB.load');
        expect(JSON.stringify(result)).not.toContain(marker);
      }
      expect(read.mock.calls.map(([, , cap]) => cap)).toEqual([20, model.length, 20, model.length]);
      read.mockClear();
      for (const name of [path + '.js', 'assets/agent-glb.js']) {
        writeFileSync(join(wsRoot, name), marker);
        expect(JSON.parse((await call('workspace.read', { path: name })).output)).toEqual({ error: 'LOCAL_MODEL_ASSET' });
      }
      expect(JSON.parse((await call('documents.read', { docRef: path })).output)).toEqual({ error: 'LOCAL_MODEL_ASSET' });
      expect((await call('workspace.read', { path }, { role: 'coordinator' })).output).not.toContain('metadata');
      expect((await call('workspace.read', { path }, { offeredTools: new Set() })).output).toContain('TOOL_NOT_OFFERED');
      expect((await call('workspace.read', { path }, { assignmentCurrent: () => false })).output).toContain('STALE_ASSIGNMENT');
      expect((await call('workspace.read', { path }, { role: 'reviewer', signal: AbortSignal.abort() })).output).not.toContain('metadata');
      expect((await call('workspace.read', { path: '../luna.glb' })).output).toContain('PATH_');
      expect(read).not.toHaveBeenCalled();

      model.writeUInt32LE(model.length - 20, 12);
      writeFileSync(join(wsRoot, path), model);
      const large = await call('workspace.read', { path });
      expect(JSON.parse(large.output).metadata).toEqual({
        sizeBytes: model.length, glb2Header: true, sha256: createHash('sha256').update(model).digest('hex'),
      });
      expect(read.mock.calls.map(([, , cap]) => cap)).toEqual([20, model.length]);
      model.writeUInt32LE(json.length, 12);
      model[20] = 0;
      writeFileSync(join(wsRoot, path), model);
      const malformed = await call('workspace.read', { path });
      expect(malformed.output).not.toContain(marker);
      expect(JSON.parse(malformed.output).metadata).not.toHaveProperty('declaredGeometryExtensions');
      writeFileSync(join(wsRoot, path), marker);
      expect(JSON.parse((await call('workspace.read', { path })).output).metadata.glb2Header).toBe(false);
    } finally {
      read.mockRestore();
    }
  });

  it('never hashes a GLB prefix above the attachment cap or parses an oversized JSON chunk', async () => {
    const { call, wsRoot } = fixture();
    const path = 'large.glb';
    const bytes = Buffer.alloc(BATCH_LIMIT + 4);
    modelBytes.copy(bytes);
    const read = vi.spyOn(ToolGateway.prototype, 'readWorkspaceBytes');
    const inspect = async (size: number, jsonLength: number) => {
      bytes.writeUInt32LE(size, 8);
      bytes.writeUInt32LE(jsonLength, 12);
      writeFileSync(join(wsRoot, path), bytes.subarray(0, size));
      read.mockClear();
      return JSON.parse((await call('workspace.read', { path }, { role: 'reviewer' })).output).metadata;
    };
    try {
      const exact = await inspect(BATCH_LIMIT, 4);
      expect(exact.sha256).toBe(createHash('sha256').update(bytes.subarray(0, BATCH_LIMIT)).digest('hex'));
      expect(read.mock.calls.map(([, , cap]) => cap)).toEqual([20, BATCH_LIMIT]);
      expect(await inspect(bytes.length, 4)).toEqual({ sizeBytes: bytes.length, glb2Header: true });
      expect(read.mock.calls.map(([, , cap]) => cap)).toEqual([20, 24]);
      expect(await inspect(bytes.length, 256 * 1024 + 4)).toEqual({ sizeBytes: bytes.length, glb2Header: true });
      expect(read.mock.calls.map(([, , cap]) => cap)).toEqual([20]);
    } finally {
      read.mockRestore();
    }
  });

  it('routes the planning set through read-only project grants and enforces revocation at dispatch', async () => {
    const { call, skillManager } = fixture();
    skillManager.scanRoot(join(process.cwd(), 'fixtures/skills'), undefined, { scope: 'builtin', isBuiltin: true });
    for (const skillId of ['skill.game-content-brief', 'skill.game-balance', 'skill.game-playtest', 'skill.game-ui', 'skill.simulation-modeling', 'skill.scientific-visualization']) {
      const role = skillId.endsWith('brief') ? 'conversation' : skillId.endsWith('balance') ? 'coordinator' : 'reviewer';
      const allowed = await call('skills.read', { skillId }, { role, skillAllowed: id => id === skillId });
      expect(allowed.ok).toBe(true);
      expect(allowed.output).toBe(readFileSync(join(process.cwd(), 'fixtures/skills', skillId.slice(6), 'SKILL.md'), 'utf8'));
      expect((await call('skills.read', { skillId }, { role, skillAllowed: () => false })).ok).toBe(false);
      expect((await call('skills.read', { skillId, relPath: '../imagegen/SKILL.md' }, { role })).ok).toBe(false);
    }
    skillManager.upsertSkill(makeTempDir('other-skills-'),
      { name: 'other', description: 'other', instructionsBody: 'other project' }, {scope: 'project', projectId: 'other'});
    expect((await call('skills.read', { skillId: 'skill.other' })).ok).toBe(false);
  });

  it('accepts only explicit independent reviews and preserves a flat FAIL', async () => {
    const { call } = fixture();
    const onReviewVerdict = vi.fn();
    const ctx = { role: 'reviewer' as const, onReviewVerdict };
    expect((await call('review.submit_verdict', { verdict: 'PASS' })).ok).toBe(false);
    expect((await call('review.submit_verdict', { verdict: {} }, ctx)).ok).toBe(false);
    expect((await call('review.submit_verdict', { verdict: { verdict: 'PASS', findings: [{ blocking: true }] } }, ctx)).ok).toBe(false);
    expect((await call('review.submit_verdict', { verdict: 'FAIL' }, ctx)).ok).toBe(true);
    expect(onReviewVerdict).toHaveBeenCalledTimes(1);
    expect(onReviewVerdict).toHaveBeenCalledWith(expect.objectContaining({ verdict: 'FAIL' }));
  });

  it('keeps corrected handoffs separate even when an executor is reused', () => {
    expect(executorReminder(0, 12)).toBeUndefined();
    expect(executorReminder(6, 12)).toContain('diagnostic probe');
    expect(executorReminder(6, 12, false)).toContain('Verify the current result');
    expect(executorReminder(6, 12, false)).not.toContain('Apply the assigned changes');
    expect(executorReminder(10, 12)).toContain('Verify');
    expect(executorReminder(11, 12)).toContain('execution.checkpoint');
    const path = handoffPath('m', 'exec', 1, 100);
    expect(handoffPath('m', 'exec', 2, 100)).not.toBe(path);
    expect(handoffPath('../m', 'exec', 1, 100)).toMatch(/^\.agent-idea\/docs\/handoffs\/[\w-]+\.md$/);
  });

  it('does not count no-op patches, identical writes or runtime notes as implementation', async () => {
    const { call } = fixture();
    const args = { path: 'app.js', content: 'app()' };
    expect((await call('workspace.write', args)).sourceChanged).toBe(true);
    expect((await call('workspace.write', args)).sourceChanged).toBe(false);
    const note = await call('workspace.write', { path: '.agent-idea/docs/handoffs/example.md', content: 'note' });
    expect(note.sourceChanged).toBeFalsy();
    const patch = '*** Begin Patch\n*** Update File: app.js\n@@\n-app()\n+app()\n*** Delete File: missing.txt\n*** End Patch';
    expect((await call('builtin.apply_patch', { patch })).sourceChanged).toBe(false);
  });

  it('describes only role-visible verification tools, without adding dispatch authority', async () => {
    const { call } = fixture();
    for (const id of ['deliverable.verify', 'deliverable:verify']) {
      const result = await call('capabilities.describe', { id });
      expect(result.ok).toBe(true);
      expect(JSON.parse(result.output).inputSchema.properties.assertions.items.properties.expectText.type).toBe('string');
    }
    expect((await call('capabilities.describe', { id: 'report.submit' })).ok).toBe(false);
    expect((await call('workspace.write', { path: 'x', content: 'no' }, {
      offeredTools: new Set(['capabilities.describe']),
    })).output).toContain('TOOL_NOT_OFFERED');
  });

  it('requires an independent OpenAI credential for external tool discovery and dispatch', async () => {
    const { call, registry } = fixture();
    registerCodexBuiltinFeatures(registry);
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network'));
    const auth = { builtinAllowed: () => true };
    const wrongVendor = 'sk-ant-' + 'unit-test-only';
    const configured = { ...auth, openAiApiKey: 'fixture-key' };
    try {
      for (const key of [undefined, '   ', wrongVendor]) {
        const context = { ...auth, openAiApiKey: key };
        const list = JSON.parse((await call('capabilities.list', {}, context)).output);
        const search = JSON.parse((await call('capabilities.search', { query: 'image_generation' }, context)).output);
        expect(search[0]).toMatchObject({ availability: 'needs-auth', callable: false });
        for (const id of ['image_generation', 'web_search', 'code_interpreter']) {
          const expected = { id: 'builtin:' + id, availability: 'needs-auth', callable: false, provider: 'openai',
            reason: 'OPENAI_API_KEY_NOT_CONFIGURED' };
          expect(list).toContainEqual(expect.objectContaining(expected));
          const description = await call('capabilities.describe', { id: 'builtin.' + id }, context);
          expect(JSON.parse(description.output)).toMatchObject(expected);
          expect(description.output).not.toContain(wrongVendor);
          const result = await call('builtin.' + id, { prompt: 'garden', query: 'garden', code: 'print(42)' }, context);
          expect(result.ok).toBe(false);
          expect(result.output).toContain('OPENAI_API_KEY_NOT_CONFIGURED');
        }
        expect((await call('builtin.file_search', { query: 'local' }, context)).ok).toBe(true);
      }
      const describe = async (ctx: Partial<Parameters<typeof executeLiveToolCall>[0]>) =>
        JSON.parse((await call('capabilities.describe', { id: 'builtin:image_generation' }, ctx)).output);
      expect(await describe(configured)).toMatchObject({ availability: 'available', callable: true });
      expect(await describe({ ...configured, role: 'reviewer' })).toMatchObject({ callable: false });
      expect(await describe({ ...configured, offeredTools: new Set(['capabilities.describe']) })).toMatchObject({ callable: false });
      expect((await call('builtin.web_search', { query: wrongVendor }, configured)).ok).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      fetch.mockRejectedValueOnce(new Error('x-api-key: ' + wrongVendor));
      const error = await call('builtin.web_search', { query: 'garden' }, configured);
      expect(JSON.stringify(error)).not.toContain(wrongVendor);
      expect(fetch).toHaveBeenCalledWith('https://api.openai.com/v1/responses', expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer fixture-key' }), redirect: 'error',
      }));
    } finally { fetch.mockRestore(); }
  });

  it('rejects every disabled built-in before dispatch, including a revoked image grant', async () => {
    const { call, wsRoot } = fixture();
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network'));
    try {
      for (const spec of CODEX_BUILTIN_FEATURES) {
        expect((await call('builtin.' + spec.featureKey, {}, { builtinAllowed: () => false })).output).toContain('BUILTIN_DENIED');
      }
      const spec = { outputPath: 'assets/test.png', prompt: 'An original moonlit garden' };
      let enabled = true;
      const ctx = { builtinAllowed: () => enabled, openAiApiKey: 'fake' };
      const generate = (args = spec) => call('builtin.image_generation', args, ctx);
      expect((await generate({ ...spec, outputPath: '../test.png' })).ok).toBe(false);
      expect((await call('builtin.image_generation', spec, { ...ctx, role: 'reviewer' })).ok).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      const b64_json = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZ0AAAAASUVORK5CYII=';
      const response = () => Response.json({ data: [{ b64_json }] });
      fetch.mockResolvedValueOnce(Response.json({ data: [{ url: 'https://invalid.example/' }] }))
        .mockResolvedValueOnce(Response.json({ data: [{ b64_json: 'AAAA' }] }))
        .mockImplementationOnce(async () => { enabled = false; return response(); })
        .mockResolvedValueOnce(response());
      expect((await generate()).output).toContain('IMAGE_DATA_MISSING');
      expect((await generate()).output).toContain('IMAGE_INVALID_PNG');
      expect((await generate()).ok).toBe(false);
      expect(existsSync(join(wsRoot, spec.outputPath))).toBe(false);
      enabled = true;
      expect((await generate()).ok).toBe(true);
      expect(readFileSync(join(wsRoot, spec.outputPath)).toString('base64')).toBe(b64_json);
      expect((await generate()).output).toContain('IMAGE_TARGET_EXISTS');
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally { fetch.mockRestore(); }
  });

  it('keeps search receipts scoped to actual returned references and separate from proof (D-4.43)', async () => {
    const { call } = fixture();
    const ctx = { builtinAllowed: () => true, openAiApiKey: 'fake' };
    const urls = Array.from({ length: 14 }, (_, i) => 'https://example.org/paper/' + i);
    const action = { sources: ['not a link', 'https://a:b@example.org/', 'https://[', urls[0], ...urls].map(url => ({ url })) };
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
      output: [{ type: 'web_search_call', status: 'completed', action }],
    }));
    const search = () => call('builtin.web_search', { query: 'unlogged query' }, ctx);
    try {
      const first = await search();
      const second = await search();
      const receipt = first.searchReceipt!;
      expect(receipt.id).toMatch(/^WS-[a-f0-9]{16}$/);
      expect(receipt.hasSummary).toBe(false);
      expect(JSON.parse(first.output)).toMatchObject({ receiptId: receipt.id, sources: urls.slice(0, 12) });
      expect(receipt.sourceSha256).toEqual(urls.slice(0, 12).map(url => createHash('sha256').update(url).digest('hex')));
      expect(first.summary).toContain(receipt.id);
      expect(JSON.stringify([receipt, first.summary])).not.toMatch(/example\.org|unlogged/);
      expect(second.searchReceipt?.id).not.toBe(receipt.id);
      expect(second.searchReceipt?.sourceSha256).toEqual(receipt.sourceSha256);
      fetch.mockResolvedValueOnce(Response.json({ output_text: 'unverified summary',
        output: [{ type: 'web_search_call', status: 'completed' }] }));
      expect((await search()).searchReceipt).toMatchObject({ hasSummary: true, sourceSha256: [] });
      fetch.mockResolvedValueOnce(Response.json({ output: [{ type: 'web_search_call', status: 'failed' }] }));
      const denied = await search();
      expect(denied.ok).toBe(false);
      expect(denied.searchReceipt).toBeUndefined();
    } finally { fetch.mockRestore(); }
  });

  it('keeps only a recognized category on a hosted calculation failure without retrying', async () => {
    const { call } = fixture();
    const ctx = { builtinAllowed: () => true, openAiApiKey: 'fake' };
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network'));
    try {
      for (const type of ['invalid_request_error', 'private_category']) {
        fetch.mockResolvedValueOnce(Response.json({ error: { type, code: 'private_id', message: 'private content' } }, { status: 400 }));
        const result = await call('builtin.code_interpreter', { code: 'print(42)' }, ctx);
        expect(result).toMatchObject({ ok: false, hostedError: { status: 400 } });
        expect(result.output).toContain('CODE_INTERPRETER_400');
        expect(result.hostedError?.category).toBe(type === 'invalid_request_error' ? type : undefined);
        expect(JSON.stringify(result)).not.toContain('private');
      }
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally { fetch.mockRestore(); }
  });

  it('distinguishes provider tool execution from an unsupported textual answer', async () => {
    const { call } = fixture();
    const ctx = { builtinAllowed: () => true, openAiApiKey: 'fake' };
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network'));
    try {
      for (const [name, args] of [['web_search', { query: 'Vulkan' }], ['code_interpreter', { code: 'print(42)' }]] as const) {
        fetch.mockResolvedValueOnce(Response.json({ output_text: '42' }));
        expect((await call('builtin.' + name, args, ctx)).output).toContain('PROVIDER_TOOL_CALL_MISSING');
      }
      fetch.mockResolvedValueOnce(Response.json({ output: [{ type: 'web_search_call', status: 'completed',
        action: { sources: [{ url: 'https://example.org/' }] } }] }));
      expect((await call('builtin.web_search', { query: 'Vulkan' }, ctx)).output).toContain('https://example.org/');
      fetch.mockResolvedValueOnce(Response.json({ output_text: 'wrong', output: [{ type: 'code_interpreter_call',
        status: 'completed', outputs: [{ type: 'logs', logs: '42' }] }] }));
      expect(JSON.parse((await call('builtin.code_interpreter', { code: 'print(42)' }, ctx)).output).output).toBe('42');
    } finally { fetch.mockRestore(); }
  });

  it.runIf(process.env.AGENT_IDEA_QEMU_SMOKE === '1')('boots a disposable x86 serial marker via builtin.qemu_emulator (TCG)', async () => {
    const { wsRoot, call } = fixture();
    // A boot sector writes to COM1 and resets the guest. -no-reboot makes QEMU exit.
    // SeaBIOS cannot read the first sector on a one-sector virtio disk.
    const boot = Buffer.alloc(1024 * 1024);
    const code = [0xba, 0xf8, 0x03]; // mov dx, 0x3f8
    for (const byte of Buffer.from('IDEA-QEMU-OK\r\n')) code.push(0xb0, byte, 0xee);
    code.push(0xb0, 0xfe, 0xe6, 0x64, 0xf4);
    boot.set(code);
    boot.writeUInt16LE(0xaa55, 510);
    writeFileSync(join(wsRoot, 'boot.img'), boot);
    const result = await call('builtin.qemu_emulator', {
      arch: 'x86_64', drivePath: 'boot.img', accel: 'tcg', memoryMb: 64, timeoutMs: 8000,
    }, { effectiveMode: 'TRUSTED_HOST_EXECUTION', sandboxBackend: 'sanitized-env' });
    expect(result.ok, result.summary).toBe(true);
    expect(JSON.parse(result.output).stdout).toContain('IDEA-QEMU-OK');
  }, 12_000);

  it('rejects attempts by an executor or reporter to bind their document to a checklist before writing', async () => {
    const { call, wsRoot } = fixture();
    for (const [role, docRef] of [['executor', 'handoffs/bad.md'], ['reporter', 'reports/bad.md']] as const) {
      const result = await call('documents.write', { docRef, checklistId: 'another', content: 'test' }, { role });
      expect(result.ok).toBe(false);
      expect(result.output).toContain('CHECKLIST_DOCUMENT_COORDINATOR_ONLY');
      expect(existsSync(join(wsRoot, '.agent-idea/docs', docRef))).toBe(false);
    }
  });

  it('allows role-scoped documents.write inside .agent-idea/docs while denying source writes for non-executors (INV-07)', async () => {
    const env = setupRuntime('agent-idea-rt-docs');

    const coordDoc = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'coord-proj-tools',
        role: 'coordinator',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'c1',
        name: 'documents.write',
        argumentsJson: '{}',
        parsedArguments: {
          docRef: 'checklists/chk-1.md',
          content: '# Checklist 1 Spec\n\nAcceptance criteria...',
        },
      },
    );
    expect(coordDoc.ok).toBe(true);
    expect(readFileSync(join(env.wsRoot, '.agent-idea/docs/checklists/chk-1.md'), 'utf8')).toContain(
      'Checklist 1 Spec',
    );

    const repDoc = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'rep-1',
        role: 'reporter',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'c2',
        name: 'documents.write',
        argumentsJson: '{}',
        parsedArguments: {
          docRef: 'reports/rep-1.md',
          content: '# Final Report',
        },
      },
    );
    expect(repDoc.ok).toBe(true);

    // Coordinator is still denied workspace.write on project source files (INV-07)
    const coordSrc = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'coord-proj-tools',
        role: 'coordinator',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'c3',
        name: 'workspace.write',
        argumentsJson: '{}',
        parsedArguments: { path: 'src/index.ts', content: 'export const x = 1;' },
      },
    );
    expect(coordSrc.ok).toBe(false);
    expect(coordSrc.output).toContain('WRITE_DENIED_FOR_ROLE:coordinator');
  });

  it('explains tab indentation on a failed hunk and only accepts an exact retry', async () => {
    const { call, wsRoot } = fixture();
    const path = join(wsRoot, 'probe.gd');
    const body = 'probe = Node3D.new()';
    const original = 'func spawn():\n\t' + body + '\n\t# unrelated workspace detail\n';
    writeFileSync(path, original);
    const patch = (indent: string) => call('builtin.apply_patch', { patch: [
      '*** Begin Patch', '*** Update File: probe.gd', '@@', '-' + indent + body,
      '+\tprobe = MeshInstance3D.new()', '*** End Patch',
    ].join('\n') });
    for (const indent of [' ', '    ', '\t ']) {
      const result = await patch(indent);
      expect(result.ok).toBe(false);
      const error = JSON.parse(result.output).error;
      expect(error).toContain('PATCH_HUNK_MISMATCH');
      expect(error).toContain(indent === '\t ' ? '1 tab(s), 1 space(s)' : '0 tab(s), ' + indent.length + ' space(s)');
      expect(error).toContain('workspace.read');
      expect(error).toContain('\\t in JSON');
      expect(error).not.toContain('unrelated workspace detail');
      expect(readFileSync(path, 'utf8')).toBe(original);
    }
    expect(await patch('\t')).toMatchObject({ ok: true, sourceChanged: true });
    expect(readFileSync(path, 'utf8')).toBe(original.replace('Node3D', 'MeshInstance3D'));
  });

  it('applies real Codex structured patches and unified diffs via builtin.apply_patch and blocks traversal', async () => {
    const env = setupRuntime('agent-idea-patch');
    const baseCtx = {
      projectId: 'proj-tools',
      sessionId: 'exec-1',
      role: 'executor' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'RESTRICTED' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    // Codex structured patch: add nested file, update it, delete temp file
    writeFileSync(join(env.wsRoot, 'obsolete.txt'), 'bye', 'utf8');
    const codexPatch = [
      '*** Begin Patch',
      '*** Add File: src/app.js',
      '+export const a = 1;',
      '+export const b = 2;',
      '*** Delete File: obsolete.txt',
      '*** End Patch',
    ].join('\n');
    const addRes = await executeLiveToolCall(baseCtx, {
      callId: 'p1',
      name: 'builtin.apply_patch',
      argumentsJson: '{}',
      parsedArguments: { patch: codexPatch },
    });
    expect(addRes.ok).toBe(true);
    expect(readFileSync(join(env.wsRoot, 'src/app.js'), 'utf8')).toBe(
      'export const a = 1;\nexport const b = 2;',
    );
    expect(existsSync(join(env.wsRoot, 'obsolete.txt'))).toBe(false);

    // Unified diff update
    const udiff = [
      '--- a/src/app.js',
      '+++ b/src/app.js',
      '@@ -1,2 +1,2 @@',
      ' export const a = 1;',
      '-export const b = 2;',
      '+export const b = 42;',
    ].join('\n');
    const updRes = await executeLiveToolCall(baseCtx, {
      callId: 'p2',
      name: 'builtin.apply_patch',
      argumentsJson: '{}',
      parsedArguments: { patch: udiff },
    });
    expect(updRes.ok).toBe(true);
    expect(readFileSync(join(env.wsRoot, 'src/app.js'), 'utf8')).toBe(
      'export const a = 1;\nexport const b = 42;',
    );

    // Traversal rejected
    const badPatch = ['*** Begin Patch', '*** Add File: ../escape.txt', '+evil', '*** End Patch'].join('\n');
    const badRes = await executeLiveToolCall(baseCtx, {
      callId: 'p3',
      name: 'builtin.apply_patch',
      argumentsJson: '{}',
      parsedArguments: { patch: badPatch },
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.output).toContain('PATH_TRAVERSAL_BLOCKED');
  });

  it('routes builtin.workspace_exec through ToolGateway sandbox and blocks RESTRICTED exec/qemu', async () => {
    const env = setupRuntime('agent-idea-sbx-exec');
    const restrictedExec = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'exec-1',
        role: 'executor',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'e1',
        name: 'builtin.workspace_exec',
        argumentsJson: '{}',
        parsedArguments: { command: 'echo hello' },
      },
    );
    expect(restrictedExec.ok).toBe(false);
    expect(restrictedExec.output).toContain('EXECUTION_MODE_RESTRICTED');

    const restrictedQemu = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'exec-1',
        role: 'executor',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'q1',
        name: 'builtin.qemu_emulator',
        argumentsJson: '{}',
        parsedArguments: { arch: 'x86_64' },
      },
    );
    expect(restrictedQemu.ok).toBe(false);
    expect(restrictedQemu.output).toContain('EMULATOR_DENIED_IN_RESTRICTED_MODE');

    const trustedExec = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'exec-1',
        role: 'executor',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'TRUSTED_HOST_EXECUTION',
        sandboxBackend: 'sanitized-env',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'e2',
        name: 'builtin.workspace_exec',
        argumentsJson: '{}',
        parsedArguments: { command: 'echo sandbox-ok' },
      },
    );
    expect(trustedExec.ok).toBe(true);
    const parsed = JSON.parse(trustedExec.output) as { stdout: string; backend: string };
    expect(parsed.stdout).toContain('sandbox-ok');
    expect(parsed.backend).toBe('sanitized-env');
  });

  it('persists per-project sessionCompactThresholdTokens override across restart', async () => {
    const appDataRoot = makeTempDir('agent-idea-proj-budget-data-');
    const targetDir = makeTempDir('agent-idea-proj-budget-ws-');
    mkdirSync(targetDir, { recursive: true });

    const h1 = new BackendIpcHandler(appDataRoot);
    await h1.handle({
      id: 'o1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-b',
      name: 'budget-demo',
      targetDir,
    });
    const setRes = await h1.handle({
      id: 's1',
      type: 'SET_PROJECT_SETTINGS',
      projectId: 'proj-b',
      sessionCompactThresholdTokens: 32_000,
    });
    expect(setRes.ok).toBe(true);

    const h2 = new BackendIpcHandler(appDataRoot);
    const effRes = await h2.handle({
      id: 'e1',
      type: 'GET_EFFECTIVE_SETTINGS',
      projectId: 'proj-b',
    });
    expect(effRes.ok).toBe(true);
    const eff = effRes.data as {
      projectOverrides: { sessionCompactThresholdTokens?: number };
      effective: { sessionCompactThresholdTokens?: number };
    };
    expect(eff.projectOverrides.sessionCompactThresholdTokens).toBe(32_000);
    expect(eff.effective.sessionCompactThresholdTokens).toBe(32_000);
  });

  it('normalizes nested intake.propose REVISE payloads, lists docs via documents.list, and smart-resolves documents.read', async () => {
    const env = setupRuntime('agent-idea-intake-docs');
    const baseCtx = {
      projectId: 'proj-tools',
      sessionId: 'conv-proj-tools',
      role: 'conversation' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'RESTRICTED' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    const addRes = await executeLiveToolCall(baseCtx, {
      callId: 'i1',
      name: 'intake.propose',
      argumentsJson: '{}',
      parsedArguments: { proposal: { clauses: [{ title: 'Original Minesweeper board' }] } },
    });
    expect(addRes.ok).toBe(true);
    const createdId = (JSON.parse(addRes.output) as { checklistIds: string[] }).checklistIds[0]!;
    expect(env.runtime.getState().checklists[createdId]?.subject).toBe('Original Minesweeper board');

    // Nested REVISE payload must extract clean subject text rather than JSON.stringify
    const revRes = await executeLiveToolCall(baseCtx, {
      callId: 'i2',
      name: 'intake.propose',
      argumentsJson: '{}',
      parsedArguments: {
        proposal: {
          clauses: [{ checklistId: createdId, action: 'REVISE', change: { subject: 'Upgraded SVG characters & chord reveal' } }],
        },
      },
    });
    expect(revRes.ok).toBe(true);
    expect(env.runtime.getState().checklists[createdId]?.subject).toBe('Upgraded SVG characters & chord reveal');
    expect(env.runtime.getState().checklists[createdId]?.subject.startsWith('{')).toBe(false);

    // documents.list discovers generated checklist doc
    const listRes = await executeLiveToolCall(baseCtx, {
      callId: 'dl1',
      name: 'documents.list',
      argumentsJson: '{}',
      parsedArguments: {},
    });
    expect(listRes.ok).toBe(true);
    const docs = (JSON.parse(listRes.output) as { documents: string[] }).documents;
    expect(docs).toContain(`.agent-idea/docs/checklists/${createdId}.md`);

    // documents.read resolves short filename inside checklists/
    const shortRead = await executeLiveToolCall(baseCtx, {
      callId: 'dr1',
      name: 'documents.read',
      argumentsJson: '{}',
      parsedArguments: { docRef: `${createdId}.md` },
    });
    expect(shortRead.ok).toBe(true);
    expect(shortRead.output).toContain('Original Minesweeper board');

    // Missing document returns structured DOCUMENT_NOT_FOUND with availableDocuments instead of raw ENOENT throw
    const missRead = await executeLiveToolCall(baseCtx, {
      callId: 'dr2',
      name: 'documents.read',
      argumentsJson: '{}',
      parsedArguments: { docRef: 'nonexistent.md' },
    });
    expect(missRead.ok).toBe(false);
    expect(JSON.parse(missRead.output).error).toBe('DOCUMENT_NOT_FOUND');
    expect(JSON.parse(missRead.output).availableDocuments).toContain(`.agent-idea/docs/checklists/${createdId}.md`);
  });

  it('automatically supersedes obsolete BLOCKED milestones when plan.propose targets the same checklist', async () => {
    const env = setupRuntime('agent-idea-supersede');
    const coordCtx = {
      projectId: 'proj-tools',
      sessionId: 'coord-proj-tools',
      role: 'coordinator' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'RESTRICTED' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    await env.runtime.commitDurableMutation('chk-s1', 'chk-s1', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: { id: 'chk-s1', subject: 'Upgrade game', generation: 1, state: 'NEW' },
    });
    await env.runtime.commitDurableMutation('ms-old', 'ms-old', 'MILESTONE_UPSERTED', 'coordinator', {
      milestone: {
        id: 'ms-old',
        revision: 1,
        state: 'BLOCKED',
        targetChecklistGenerations: { 'chk-s1': 1 },
        dependencyIds: [],
        ownerCoordinatorId: 'coord-proj-tools',
        ownershipEpoch: 1,
        workGroupId: 'wg-main',
      },
    });

    const planRes = await executeLiveToolCall(coordCtx, {
      callId: 'pl1',
      name: 'plan.propose',
      argumentsJson: '{}',
      parsedArguments: {
        proposal: {
          milestones: [{ id: 'ms-new-1', title: 'New pass', checklistIds: ['chk-s1'], dependencyIds: [] }],
        },
      },
    });
    expect(planRes.ok).toBe(true);
    expect(env.runtime.getState().milestones['ms-old']?.state).toBe('SUPERSEDED');
    expect(env.runtime.getState().milestones['ms-new-1']?.state).toBe('PLANNED');
  });

  it('uses tokenized multi-word matching for file_search and capabilities.list/search with safe fallbacks', async () => {
    const env = setupRuntime('agent-idea-tok-search');
    env.registry.register({
      id: 'builtin:workspace_exec',
      kind: 'builtin',
      sourceId: 'test',
      name: 'Workspace Command Execution',
      description: 'Run tests in sandbox',
      revision: '1',
      availability: 'available',
      effects: 'write',
      policyRef: 'test',
    });
    writeFileSync(join(env.wsRoot, 'index.html'), '<html></html>', 'utf8');
    writeFileSync(join(env.wsRoot, 'game.js'), 'export const x = 1;', 'utf8');

    const ctx = {
      projectId: 'proj-tools',
      sessionId: 'conv-1',
      role: 'conversation' as const,
      workspaceRoot: env.wsRoot,
      effectiveMode: 'TRUSTED_HOST_EXECUTION' as const,
      runtime: env.runtime,
      registry: env.registry,
      skillManager: env.skillManager,
      clock: env.clock,
    };

    const fsHit = await executeLiveToolCall(ctx, {
      callId: 'f1',
      name: 'builtin.file_search',
      argumentsJson: '{}',
      parsedArguments: { query: 'index.html Minesweeper game implementation' },
    });
    expect(fsHit.ok).toBe(true);
    const hitFiles = JSON.parse(fsHit.output).files as string[];
    expect(hitFiles).toEqual(expect.arrayContaining(['index.html', 'game.js']));

    const fsFallback = await executeLiveToolCall(ctx, {
      callId: 'f2',
      name: 'builtin.file_search',
      argumentsJson: '{}',
      parsedArguments: { query: 'nonexistent-xyz-module' },
    });
    expect(fsFallback.ok).toBe(true);
    expect(JSON.parse(fsFallback.output).files.length).toBeGreaterThanOrEqual(2);

    const capHit = await executeLiveToolCall(ctx, {
      callId: 'c1',
      name: 'capabilities.list',
      argumentsJson: '{}',
      parsedArguments: { filter: 'workspace execution' },
    });
    expect(capHit.ok).toBe(true);
    expect(JSON.parse(capHit.output)[0]?.id).toBe('builtin:workspace_exec');

    const capMiss = await executeLiveToolCall(ctx, {
      callId: 'c2',
      name: 'capabilities.search',
      argumentsJson: '{}',
      parsedArguments: { query: 'quantum-teleport' },
    });
    expect(capMiss.ok).toBe(true);
    expect(JSON.parse(capMiss.output).availableIds).toContain('builtin:workspace_exec');
  });

  it('retires obsolete checklists via intake.propose SUPERSEDE / CANCEL / ARCHIVE actions', async () => {
    const env = setupRuntime('agent-idea-intake-retire');
    await env.runtime.commitDurableMutation('seed-c1', 'chk-old-1', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-old-1',
        subject: 'Legacy 2D board task',
        reasonId: 'r1',
        generation: 1,
        state: 'VERIFY',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-old-1.md',
      },
    });
    await env.runtime.commitDurableMutation('seed-c2', 'chk-old-2', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-old-2',
        subject: 'Old report task',
        reasonId: 'r2',
        generation: 1,
        state: 'VERIFY',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-old-2.md',
      },
    });

    const retireRes = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'conv-1',
        role: 'conversation',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'ret-1',
        name: 'intake.propose',
        argumentsJson: '{}',
        parsedArguments: {
          proposal: {
            clauses: [
              { action: 'SUPERSEDE', existingChecklistId: 'chk-old-1', subject: 'Legacy 2D board task' },
              { action: 'ARCHIVE', existingChecklistId: 'chk-old-2', subject: 'Old report task' },
            ],
          },
        },
      },
    );
    expect(retireRes.ok).toBe(true);
    expect(env.runtime.getState().checklists['chk-old-1']?.state).toBe('CANCELLED');
    expect(env.runtime.getState().checklists['chk-old-2']?.state).toBe('ARCHIVED');
  });

  it('transitions VERIFY/EXEC checklists to REFORM when revised via intake.propose REVISE', async () => {
    const env = setupRuntime('agent-idea-intake-reform');
    await env.runtime.commitDurableMutation('seed-v1', 'chk-rev-1', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-rev-1',
        subject: 'Old 2D board',
        reasonId: 'r1',
        generation: 1,
        state: 'VERIFY',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-rev-1.md',
      },
    });
    const revRes = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'conv-1',
        role: 'conversation',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
      },
      {
        callId: 'rev-1',
        name: 'intake.propose',
        argumentsJson: '{}',
        parsedArguments: {
          proposal: {
            clauses: [{ action: 'REVISE', checklistId: 'chk-rev-1', subject: 'True real-time 3D walking-character board' }],
          },
        },
      },
    );
    expect(revRes.ok).toBe(true);
    expect(env.runtime.getState().checklists['chk-rev-1']?.state).toBe('REFORM');
    expect(env.runtime.getState().checklists['chk-rev-1']?.generation).toBe(2);
    expect(env.runtime.getState().checklists['chk-rev-1']?.subject).toBe('True real-time 3D walking-character board');
  });

  it('supersedes stale PLANNED and RUNNING milestones on plan.propose and fires onStateChanged', async () => {
    const env = setupRuntime('agent-idea-ms-supersede');
    await env.runtime.commitDurableMutation('seed-chk', 'chk-3d', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-3d',
        subject: '3D game board',
        reasonId: 'r1',
        generation: 1,
        state: 'NEW',
        activeDocumentRef: '.agent-idea/docs/checklists/chk-3d.md',
      },
    });
    await env.runtime.commitDurableMutation('seed-m1', 'ms-old-plan', 'MILESTONE_UPSERTED', 'coordinator', {
      milestone: {
        id: 'ms-old-plan',
        title: 'Old planned',
        description: '',
        revision: 1,
        state: 'PLANNED',
        dependencyIds: [],
        acceptanceCriteria: [],
        targetChecklistGenerations: { 'chk-3d': 1 },
      },
    });
    await env.runtime.commitDurableMutation('seed-m2', 'ms-old-run', 'MILESTONE_UPSERTED', 'coordinator', {
      milestone: {
        id: 'ms-old-run',
        title: 'Old orphaned running',
        description: '',
        revision: 1,
        state: 'RUNNING',
        dependencyIds: [],
        acceptanceCriteria: [],
        targetChecklistGenerations: { 'chk-3d': 1 },
      },
    });

    const reasons: string[] = [];
    const planRes = await executeLiveToolCall(
      {
        projectId: 'proj-tools',
        sessionId: 'coord-1',
        role: 'coordinator',
        workspaceRoot: env.wsRoot,
        effectiveMode: 'RESTRICTED',
        runtime: env.runtime,
        registry: env.registry,
        skillManager: env.skillManager,
        clock: env.clock,
        onStateChanged: (r) => reasons.push(r),
      },
      {
        callId: 'plan-new',
        name: 'plan.propose',
        argumentsJson: '{}',
        parsedArguments: {
          proposal: {
            milestones: [
              {
                id: 'ms-new-3d',
                title: 'New 3D implementation',
                checklistIds: ['chk-3d'],
                dependencyIds: [],
                acceptanceCriteria: ['True 3D canvas renders'],
              },
            ],
          },
        },
      },
    );
    expect(planRes.ok).toBe(true);
    expect(env.runtime.getState().milestones['ms-old-plan']?.state).toBe('SUPERSEDED');
    expect(env.runtime.getState().milestones['ms-old-run']?.state).toBe('SUPERSEDED');
    expect(env.runtime.getState().milestones['ms-new-3d']?.state).toBe('PLANNED');
    expect(reasons).toContain('MILESTONE_PLANNED');
  });

  it('blocks a disconnected Executor and still reviews its independent sibling', async () => {
    const h = new BackendIpcHandler(makeTempDir('provider-interrupted-'));
    const projectId = 'parallel';
    const internals = h as unknown as {
      credentials: { openai: string | null };
      runtimes: Map<string, { runtime: ProjectRuntime }>;
      runLiveProjectPipeline(id: string): Promise<void>;
      runLiveRoleSession(args: { role: string; workingContext: string; latestTurn: string }): Promise<unknown>;
    };
    try {
      const opened = await h.handle({ id: 'parallel-open', type: 'PROJECT_OPEN_FOLDER', projectId,
        name: projectId, targetDir: makeTempDir('independent-work-') });
      expect(opened.ok).toBe(true);
      const { runtime } = internals.runtimes.get(projectId)!;
      for (const id of ['lost', 'ready']) {
        await runtime.commitDurableMutation('seed-' + id, id, 'CHECKLIST_COMMITTED', 'controller', {
          checklist: { id, subject: id, state: 'NEW', reasonId: 'source-' + id, generation: 1 },
        });
        await runtime.commitDurableMutation('ms-' + id, id, 'MILESTONE_UPSERTED', 'controller', {
          milestone: { id, state: 'PLANNED', revision: 1, ownerCoordinatorId: 'coord', ownershipEpoch: 1,
            workGroupId: 'parallel', dependencyIds: [], targetChecklistGenerations: { [id]: 1 } },
        });
      }
      const calls = vi.spyOn(internals, 'runLiveRoleSession').mockImplementation(async ({role, workingContext}) => ({
        modelId: 'fixture', totalInputTokens: 0, totalCachedTokens: 0, replyText: role, steps: [],
        ...(role === 'executor' && workingContext.startsWith('Assigned Milestone: lost ') ? { error: 'ECONNRESET' } : {}),
        ...(role === 'reviewer' ? { reviewVerdict: { verdict: 'PASS', summary: 'checked independent task' } } : {}),
      }));
      internals.credentials.openai = 'fixture-no-network';
      await internals.runLiveProjectPipeline(projectId);
      const state = runtime.getState();
      expect(state.milestones.lost?.state).toBe('BLOCKED');
      expect(state.milestones.lost?.reviewVerdict).toBeUndefined();
      expect(state.checklists.lost?.state).not.toBe('DONE');
      expect(state.milestones.ready?.state).toBe('SUCCEEDED');
      expect(state.checklists.ready?.state).toBe('DONE');
      expect(calls.mock.calls.filter(([a]) => a.role === 'executor')).toHaveLength(2);
      for (const [args] of calls.mock.calls.filter(([a]) => a.role === 'executor')) {
        expect(args.latestTurn).toContain('gather missing evidence');
        expect(args.latestTurn).not.toContain('build real code/assets');
      }
      expect(calls.mock.calls.find(([a]) => a.role === 'reporter')?.[0].workingContext)
        .toContain('Interrupted before handoff: lost');
    } finally {
      internals.credentials.openai = null;
      h.shutdown();
    }
  });

  it('recovers orphaned RUNNING and VERIFYING milestones on PROJECT_REOPEN', async () => {
    const appDataRoot = makeTempDir('agent-idea-orphan-ms-data-');
    const projDir = makeTempDir('agent-idea-orphan-ms-proj-');
    const h1 = new BackendIpcHandler(appDataRoot);
    const open = await h1.handle({
      id: 'op-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-orphan',
      name: 'orphan-demo',
      targetDir: projDir,
    });
    expect(open.ok).toBe(true);
    // Inject orphaned RUNNING milestone into runtime state directly via store/internal entry
    const rtEntry = (h1 as unknown as { runtimes: Map<string, { runtime: { commitDurableMutation: (...a: unknown[]) => Promise<void> } }> }).runtimes.get('proj-orphan');
    await rtEntry!.runtime.commitDurableMutation('seed-orph', 'ms-orph-1', 'MILESTONE_UPSERTED', 'controller', {
      milestone: {
        id: 'ms-orph-1',
        title: 'Interrupted task',
        description: '',
        revision: 1,
        state: 'RUNNING',
        dependencyIds: [],
        acceptanceCriteria: [],
        targetChecklistGenerations: {},
      },
    });
    h1.shutdown();

    const h2 = new BackendIpcHandler(appDataRoot);
    const reopen = await h2.handle({ id: 're-1', type: 'PROJECT_REOPEN', projectId: 'proj-orphan' });
    expect(reopen.ok).toBe(true);
    const snap = await h2.handle({ id: 'sn-1', type: 'STATUS_SNAPSHOT', projectId: 'proj-orphan' });
    const msList = ((snap.data as { milestones?: Array<{ id: string; state: string; reviewVerdict?: string }> }).milestones) ?? [];
    const recovered = msList.find((m) => m.id === 'ms-orph-1');
    expect(recovered?.state).toBe('FAILED');
    expect(recovered?.reviewVerdict).toBe('STALE');
    h2.shutdown();
  });
});
