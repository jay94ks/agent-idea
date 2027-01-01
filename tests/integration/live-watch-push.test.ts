import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BackendIpcHandler, type RuntimePushEvent } from '../../apps/backend/src/ipc-server.js';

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

describe('Real-Time Push Updates for Read-Only Inspector & Active Watch', () => {
  it('emits monotonic RUNTIME_EVENT pushes with full snapshots without polling STATUS_SNAPSHOT', async () => {
    const appDataRoot = makeTempDir('agent-idea-push-data-');
    const targetDir = makeTempDir('agent-idea-push-proj-');
    mkdirSync(targetDir, { recursive: true });

    const pushed: RuntimePushEvent[] = [];
    const handler = new BackendIpcHandler(appDataRoot, (ev) => {
      pushed.push(ev);
    });

    const openRes = await handler.handle({
      id: 'open-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-push',
      name: 'push-demo',
      targetDir,
    });
    expect(openRes.ok).toBe(true);

    const chatRes = await handler.handle({
      id: 'chat-1',
      type: 'CHAT_SEND',
      projectId: 'proj-push',
      text: 'Build a real-time watcher dashboard',
    });
    expect(chatRes.ok).toBe(true);

    const compactRes = await handler.handle({
      id: 'cmp-1',
      type: 'SESSION_COMPACT',
      projectId: 'proj-push',
      sessionId: 'conv-proj-push',
    });
    expect(compactRes.ok).toBe(true);

    const reassignRes = await handler.handle({
      id: 're-1',
      type: 'SESSIONS_REASSIGN_DEFAULT_MODELS',
      projectId: 'proj-push',
    });
    expect(reassignRes.ok).toBe(true);

    const stopRes = await handler.handle({
      id: 'stop-1',
      type: 'CONTROL_STOP',
      projectId: 'proj-push',
    });
    expect(stopRes.ok).toBe(true);

    const resumeRes = await handler.handle({
      id: 'res-1',
      type: 'CONTROL_RESUME',
      projectId: 'proj-push',
    });
    expect(resumeRes.ok).toBe(true);

    expect(pushed.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < pushed.length; i++) {
      expect(pushed[i]!.seq).toBeGreaterThan(pushed[i - 1]!.seq);
      expect(pushed[i]!.kind).toBe('RUNTIME_EVENT');
      expect(pushed[i]!.projectId).toBe('proj-push');
    }

    const reasons = pushed.map((e) => e.reason);
    expect(reasons).toContain('MESSAGE_ADDED');
    expect(reasons).toContain('SESSION_EVENT');
    expect(reasons).toContain('CONTROL_STOP');
    expect(reasons).toContain('CONTROL_RESUME');

    const stopEv = pushed.find((e) => e.reason === 'CONTROL_STOP')!;
    expect(stopEv.snapshot.stopped).toBe(true);
    expect(typeof stopEv.snapshot.safetyEpoch).toBe('number');

    const resumeEv = pushed.find((e) => e.reason === 'CONTROL_RESUME')!;
    expect(resumeEv.snapshot.stopped).toBe(false);
    expect(Array.isArray(resumeEv.snapshot.sessions)).toBe(true);
    expect(Array.isArray(resumeEv.snapshot.checklistsFull)).toBe(true);
    expect(Array.isArray(resumeEv.snapshot.messages)).toBe(true);
    expect(resumeEv.snapshot.memorySummary).toBeDefined();
  });

  it('defaults UI locale to en and persists ko/en changes across backend restart', async () => {
    const appDataRoot = makeTempDir('agent-idea-locale-data-');
    const handler1 = new BackendIpcHandler(appDataRoot);

    const initial = await handler1.handle({ id: 'loc-1', type: 'GET_APP_SETTINGS' });
    expect(initial.ok).toBe(true);
    expect((initial.data as { locale: string }).locale).toBe('en');

    const setKo = await handler1.handle({ id: 'loc-2', type: 'SET_APP_SETTINGS', locale: 'ko' });
    expect(setKo.ok).toBe(true);
    expect((setKo.data as { locale: string }).locale).toBe('ko');

    const handler2 = new BackendIpcHandler(appDataRoot);
    const afterRestart = await handler2.handle({ id: 'loc-3', type: 'GET_APP_SETTINGS' });
    expect(afterRestart.ok).toBe(true);
    expect((afterRestart.data as { locale: string }).locale).toBe('ko');

    const setEn = await handler2.handle({ id: 'loc-4', type: 'SET_APP_SETTINGS', locale: 'en' });
    expect(setEn.ok).toBe(true);
    expect((setEn.data as { locale: string }).locale).toBe('en');
  });

  it('persists pipeline language policy, reuses warm sessions with cache hits, and returns categorized memorySummary', async () => {
    const appDataRoot = makeTempDir('agent-idea-reuse-data-');
    const targetDir = makeTempDir('agent-idea-reuse-proj-');
    mkdirSync(targetDir, { recursive: true });

    const handler = new BackendIpcHandler(appDataRoot);
    const appDefaults = await handler.handle({ id: 'lp-0', type: 'GET_APP_SETTINGS' });
    expect(appDefaults.ok).toBe(true);
    expect((appDefaults.data as { thinkInEnglish: boolean; reportLanguage: string }).thinkInEnglish).toBe(true);
    expect((appDefaults.data as { thinkInEnglish: boolean; reportLanguage: string }).reportLanguage).toBe('auto');

    await handler.handle({
      id: 'lp-open',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-reuse',
      name: 'reuse-demo',
      targetDir,
    });
    const setProjLang = await handler.handle({
      id: 'lp-proj',
      type: 'SET_PROJECT_SETTINGS',
      projectId: 'proj-reuse',
      reportLanguage: 'ko',
      thinkInEnglish: true,
    });
    expect(setProjLang.ok).toBe(true);
    expect((setProjLang.data as { effective: { reportLanguage: string; thinkInEnglish: boolean } }).effective.reportLanguage).toBe('ko');
    expect((setProjLang.data as { effective: { reportLanguage: string; thinkInEnglish: boolean } }).effective.thinkInEnglish).toBe(true);

    // Run 2 turns and verify warm sessions are reused with higher cache hit rates
    const t1 = await handler.handle({ id: 't-1', type: 'CHAT_SEND', projectId: 'proj-reuse', text: 'Create board model' });
    expect(t1.ok).toBe(true);
    const t2 = await handler.handle({ id: 't-2', type: 'CHAT_SEND', projectId: 'proj-reuse', text: 'Add timer module' });
    expect(t2.ok).toBe(true);
    expect((t2.data as { replyText: string }).replyText).toContain('작업을 완료했습니다');

    const snap = await handler.handle({ id: 'sn-1', type: 'STATUS_SNAPSHOT', projectId: 'proj-reuse' });
    expect(snap.ok).toBe(true);
    const data = snap.data as {
      sessions: Array<{ sessionId: string; role: string; state: string; archived: boolean; reuseCount?: number; totalCachedTokens?: number; cacheHitRatePct?: number }>;
      memorySummary: { totalCount: number; countsByKind: Record<string, number>; countsByValidity: Record<string, number>; entries: Array<{ kind: string; confidence?: number }> };
    };
    const execSlot = data.sessions.find((s) => s.sessionId === 'exec-proj-reuse-slot-1');
    expect(execSlot).toBeDefined();
    expect(execSlot!.archived).toBe(false);
    expect(execSlot!.state).toBe('IDLE');
    expect(execSlot!.reuseCount).toBe(2);
    expect(execSlot!.totalCachedTokens).toBeGreaterThan(0);
    expect(execSlot!.cacheHitRatePct).toBeGreaterThan(30);

    expect(data.memorySummary.totalCount).toBeGreaterThanOrEqual(4);
    expect(data.memorySummary.countsByKind.project).toBeGreaterThanOrEqual(2);
    expect(data.memorySummary.countsByKind.procedural).toBeGreaterThanOrEqual(2);
    expect(data.memorySummary.countsByValidity.active).toBeGreaterThanOrEqual(4);
    expect(data.memorySummary.entries[0]?.confidence).toBeGreaterThan(0);
  });
});
