import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as models from '@agent-idea/model-openai';
import { BackendIpcHandler, OnboardingManager } from '../../apps/backend/src/index.js';

describe('M1D Project Onboarding Acceptance (IMPLEMENTATION.md §11.1)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  function makeDir(prefix: string): string {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
  }

  it('covers New, non-empty rejection, Git/Folder import preservation, Reopen, and project isolation', async () => {
    const appData = makeDir('agent-idea-onb-');
    const mgr = new OnboardingManager(appData);

    // 1. Empty new project requires explicit folder path
    expect(() => mgr.createNewProject('p0', 'No Folder')).toThrow('FOLDER_PATH_REQUIRED');
    const p1Dir = makeDir('agent-idea-p1-');
    const p1 = mgr.createNewProject('p1', 'New App', p1Dir);
    expect(p1.onboarding.state).toBe('READY');
    expect(p1.source.baselineCommit.length).toBe(40);

    // 2. Non-empty target directory rejected
    const nonempty = makeDir('agent-idea-nonempty-');
    writeFileSync(join(nonempty, 'existing.txt'), 'keep me', 'utf8');
    expect(() => mgr.createNewProject('p2', 'Overwrite', nonempty)).toThrow(
      'TARGET_DIR_NONEMPTY_USE_IMPORT',
    );

    // 3. Existing Git repo import leaves original HEAD/index/worktree/untracked unchanged
    const srcGit = makeDir('agent-idea-srcgit-');
    execFileSync('git', ['init'], { cwd: srcGit });
    execFileSync('git', ['config', 'user.email', 'u@example.com'], { cwd: srcGit });
    execFileSync('git', ['config', 'user.name', 'User'], { cwd: srcGit });
    writeFileSync(join(srcGit, 'a.ts'), 'export const a = 1;\n', 'utf8');
    execFileSync('git', ['add', 'a.ts'], { cwd: srcGit });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: srcGit });
    writeFileSync(join(srcGit, 'untracked.txt'), 'dirty-untracked', 'utf8');

    const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: srcGit, encoding: 'utf8' }).trim();
    const p3 = mgr.importExistingGitRepo('p3', 'Imported Git', srcGit);
    expect(p3.source.baselineCommit).toBe(origHead);
    expect(readFileSync(join(srcGit, 'untracked.txt'), 'utf8')).toBe('dirty-untracked');

    // 4. Non-Git folder import creates traceable baseline
    const srcFolder = makeDir('agent-idea-folder-');
    mkdirSync(join(srcFolder, 'src'), { recursive: true });
    writeFileSync(join(srcFolder, 'src', 'index.ts'), 'console.log(1);', 'utf8');
    const p4 = mgr.importLocalFolder('p4', 'Folder App', srcFolder);
    expect(p4.observations[0]?.kind).toBe('OBSERVED');
    expect(p4.observations[0]?.verified).toBe(true);

    // 5. Reopen increments ownershipEpoch without losing project
    const reopened = mgr.reopenProject('p3');
    expect(reopened.onboarding.mode).toBe('REOPEN');
    expect(reopened.onboarding.ownershipEpoch).toBe(2);

    // 6. Backend IPC isolation: two projects have separate status projections
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network in onboarding'));
    const catalog = vi.spyOn(models, 'fetchOpenAIModelCatalog').mockResolvedValue({
      models: models.FALLBACK_MODELS,
      fromLiveApi: false,
    });
    const ipc = new BackendIpcHandler(makeDir('agent-idea-ipc-'));
    const iso1Dir = makeDir('agent-idea-iso1-');
    const iso2Dir = makeDir('agent-idea-iso2-');
    await ipc.handle({ id: '1', type: 'PROJECT_NEW', projectId: 'iso-1', name: 'Iso 1', targetDir: iso1Dir });
    await ipc.handle({ id: '2', type: 'PROJECT_NEW', projectId: 'iso-2', name: 'Iso 2', targetDir: iso2Dir });
    const s1 = await ipc.handle({ id: '3', type: 'STATUS_SNAPSHOT', projectId: 'iso-1' });
    const s2 = await ipc.handle({ id: '4', type: 'STATUS_SNAPSHOT', projectId: 'iso-2' });
    expect((s1.data as { projectId: string }).projectId).toBe('iso-1');
    expect((s2.data as { projectId: string }).projectId).toBe('iso-2');
    expect((s1.data as { safetyEpoch: number }).safetyEpoch).toBe(1);
    expect((s1.data as { executionMode: string }).executionMode).toBe('RESTRICTED');

    // Per-project Execution Mode opt-in only affects iso-1, not iso-2
    await ipc.handle({
      id: '4b',
      type: 'SET_EXECUTION_MODE',
      projectId: 'iso-1',
      executionMode: 'TRUSTED_HOST_EXECUTION',
    });
    const s1After = await ipc.handle({ id: '4c', type: 'STATUS_SNAPSHOT', projectId: 'iso-1' });
    const s2After = await ipc.handle({ id: '4d', type: 'STATUS_SNAPSHOT', projectId: 'iso-2' });
    expect((s1After.data as { executionMode: string }).executionMode).toBe('TRUSTED_HOST_EXECUTION');
    expect((s2After.data as { executionMode: string }).executionMode).toBe('RESTRICTED');

    // Application-Wide -> Project-Wide settings inheritance & override
    await ipc.handle({
      id: '4e',
      type: 'SET_APP_SETTINGS',
      defaultModel: 'astra',
      roleModels: { reviewer: 'o4-mini' },
    });
    await ipc.handle({
      id: '4f',
      type: 'SET_PROJECT_SETTINGS',
      projectId: 'iso-1',
      defaultModel: 'gpt-4.1',
    });
    const eff1 = await ipc.handle({ id: '4g', type: 'GET_EFFECTIVE_SETTINGS', projectId: 'iso-1' });
    const eff2 = await ipc.handle({ id: '4h', type: 'GET_EFFECTIVE_SETTINGS', projectId: 'iso-2' });
    expect((eff1.data as { effective: { defaultModel: string; roleModels: Record<string, string> } }).effective.defaultModel).toBe('gpt-4.1');
    expect((eff1.data as { effective: { roleModels: Record<string, string> } }).effective.roleModels.reviewer).toBe('o4-mini');
    expect((eff2.data as { effective: { defaultModel: string } }).effective.defaultModel).toBe('astra');

    // 7. In-app OPENAI_API_KEY IPC: stores in backend memory, never echoes raw key, clears cleanly
    const setRes = await ipc.handle({
      id: '5',
      type: 'SET_OPENAI_API_KEY',
      apiKey: 'sk-test-secret-12345',
      model: 'gpt-4.1-mini',
    });
    expect(setRes.ok).toBe(true);
    expect(catalog).toHaveBeenCalledWith('sk-test-secret-12345');
    expect(JSON.stringify(setRes)).not.toContain('sk-test-secret-12345');
    expect((setRes.data as { configured: boolean }).configured).toBe(true);

    const statusRes = await ipc.handle({ id: '6', type: 'GET_PROVIDER_STATUS' });
    expect((statusRes.data as { configured: boolean }).configured).toBe(true);

    const clrRes = await ipc.handle({ id: '7', type: 'CLEAR_OPENAI_API_KEY' });
    expect((clrRes.data as { configured: boolean }).configured).toBe(false);

    // 8. Unified PROJECT_OPEN_FOLDER auto-decides NEW vs IMPORT_FOLDER vs IMPORT_GIT
    const emptyAutoDir = makeDir('agent-idea-auto-empty-');
    const autoNew = await ipc.handle({
      id: '8',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'auto-new',
      name: 'Auto New',
      targetDir: emptyAutoDir,
    });
    expect((autoNew.data as { action: string }).action).toBe('NEW');

    const nonEmptyAutoDir = makeDir('agent-idea-auto-folder-');
    writeFileSync(join(nonEmptyAutoDir, 'README.md'), '# Existing', 'utf8');
    const autoFolder = await ipc.handle({
      id: '9',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'auto-folder',
      name: 'Auto Folder',
      targetDir: nonEmptyAutoDir,
    });
    expect((autoFolder.data as { action: string }).action).toBe('IMPORT_FOLDER');

    const autoGit = await ipc.handle({
      id: '10',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'auto-git',
      name: 'Auto Git',
      targetDir: srcGit,
    });
    expect((autoGit.data as { action: string }).action).toBe('IMPORT_GIT');
    expect((autoGit.data as { sessions: Array<{ role: string }> }).sessions.map((s) => s.role)).toEqual([
      'conversation',
      'coordinator',
    ]);

    // 9. CHAT_SEND automatically spawns executor & reviewer sessions and keeps them warm (IDLE) for prompt-cache reuse
    const chatRes = await ipc.handle({
      id: '11',
      type: 'CHAT_SEND',
      projectId: 'auto-new',
      text: 'Implement healthcheck endpoint',
    });
    expect(chatRes.ok).toBe(true);
    const sessionsAfter = (chatRes.data as { sessions: Array<{ role: string; state: string; archived: boolean }> }).sessions;
    expect(sessionsAfter.some((s) => s.role === 'executor' && s.state === 'IDLE' && !s.archived)).toBe(true);
    expect(sessionsAfter.some((s) => s.role === 'reviewer' && s.state === 'IDLE' && !s.archived)).toBe(true);

    ipc.shutdown();
    expect(network).not.toHaveBeenCalled();
  });
});
