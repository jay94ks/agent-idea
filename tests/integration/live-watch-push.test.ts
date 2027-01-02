import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { OpenAIResponsesProvider, type ModelEvent } from '@agent-idea/model-openai';
import { roleStream, STOP_DRAIN_MS } from '../../apps/backend/src/role-stream.js';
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
  it('releases an unresponsive role stream after Stop and ignores a delayed failure', async () => {
    vi.useFakeTimers();
    try {
      const stop = new AbortController();
      let rejectLate!: (e: Error) => void;
      const pending = new Promise<IteratorResult<ModelEvent>>((_resolve, reject) => { rejectLate = reject; });
      const close = vi.fn(async () => ({ done: true as const, value: undefined }));
      const source = { [Symbol.asyncIterator]: () => ({ next: () => pending, return: close }) };
      const stream = roleStream(source, stop.signal);
      const next = stream.next();
      stop.abort();
      await vi.advanceTimersByTimeAsync(STOP_DRAIN_MS - 1);
      expect(close).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await next).toEqual({ done: true, value: undefined });
      expect(close).toHaveBeenCalledOnce();
      rejectLate(new Error('transport finished after cancellation'));
      expect((await stream.next()).done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('interrupts only the stopped project’s active role streams and discards late calls after Resume', async () => {
    const handler = new BackendIpcHandler(makeTempDir('agent-idea-role-stop-'));
    const backend = handler as unknown as {
      credentials: { openai: string | null };
      runLiveRoleSession(params: Record<string, unknown>): Promise<{
        replyText: string; totalInputTokens: number; steps: unknown[]; error?: string;
      }>;
    };
    const run = vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn')
      .mockImplementation(async function* (): AsyncGenerator<ModelEvent> {
        yield { type: 'completed', responseId: 'fresh', outputText: 'Fresh turn', toolCalls: [] };
      });
    let release!: () => void;
    const paused = new Promise<void>(resolve => { release = resolve; });
    const turn = (projectId: string, final = false) => backend.runLiveRoleSession({
      projectId, role: final ? 'coordinator' : 'conversation',
      sessionId: (final ? 'coord-' : 'conv-') + projectId, latestTurn: 'Status?', maxRounds: 1,
    });
    const pending = async (projectId: string, final = false) => {
      if (final) run.mockImplementationOnce(async function* (): AsyncGenerator<ModelEvent> {
        yield { type: 'completed', responseId: 'empty', outputText: '', toolCalls: [] };
      });
      let ready!: (signal: AbortSignal) => void;
      const started = new Promise<AbortSignal>(resolve => { ready = resolve; });
      run.mockImplementationOnce(async function* (request, signal): AsyncGenerator<ModelEvent> {
        expect(!!request.toolChoiceNone).toBe(final);
        yield { type: 'usage', inputTokens: 42, cachedTokens: 8, outputTokens: 3 };
        ready(signal);
        await paused;
        if (final) {
          yield { type: 'error', code: 'ABORTED', message: 'Request aborted', retryable: false };
        } else {
          // Simulate a transport that completes despite seeing cancellation.
          yield { type: 'completed', responseId: 'late', outputText: 'Finished', toolCalls: projectId === 'target'
            ? [{ name: 'documents.list', callId: 'late', argumentsJson: '{}', parsedArguments: {} }] : [] };
        }
      });
      const result = turn(projectId, final);
      const signal = await Promise.race([started, result.then(() => { throw new Error('Stream ended before Stop'); })]);
      return { signal, result };
    };
    try {
      for (const projectId of ['target', 'other']) {
        const opened = await handler.handle({ id: 'open-' + projectId, type: 'PROJECT_OPEN_FOLDER',
          projectId, name: projectId, targetDir: makeTempDir('agent-idea-stop-source-') });
        expect(opened.ok).toBe(true);
      }
      backend.credentials.openai = 'test-local';
      const normal = await pending('target');
      const summary = await pending('target', true);
      const other = await pending('other');
      const aborted = () => [normal, summary, other].map(turn => turn.signal.aborted);
      const stop = (scopeId: string) => handler.handle({ type: 'CONTROL_STOP', id: 'stop-' + scopeId,
        projectId: 'target', scopeId });
      expect((await stop('unrelated-milestone')).ok).toBe(true);
      expect(aborted()).toEqual([false, false, false]);
      const acknowledgement = stop('*');
      expect(aborted()).toEqual([true, true, false]);
      expect((await acknowledgement).ok).toBe(true);
      expect((await turn('target')).error).toBe('PROJECT_STOPPED_RESUME_REQUIRED');
      expect((await handler.handle({ type: 'CONTROL_RESUME', id: 'resume', projectId: 'target' })).ok).toBe(true);
      release();
      expect(await normal.result).toMatchObject({ error: 'PROJECT_STOPPED_RESUME_REQUIRED', replyText: '',
        steps: [], totalInputTokens: 42 });
      expect(await summary.result).toMatchObject({ error: 'ABORTED: Request aborted', replyText: '', totalInputTokens: 42 });
      expect((await other.result).replyText).toBe('Finished');
      expect(run).toHaveBeenCalledTimes(4);
      expect((await turn('target')).replyText).toBe('Fresh turn');
      expect(run).toHaveBeenCalledTimes(5);
      expect((await stop('*')).ok).toBe(true);
      expect(run.mock.calls.at(-1)![1].aborted).toBe(false);
    } finally {
      release();
      backend.credentials.openai = null;
      run.mockRestore();
      handler.shutdown();
    }
  });

  it('projects tool input timestamps only while the stream is active and preserves the session history', async () => {
    const root = makeTempDir('agent-idea-activity-');
    const projectId = 'activity';
    const sessionId = 'conv-activity';
    const pushed: RuntimePushEvent[] = [];
    const handler = new BackendIpcHandler(root, ev => pushed.push(ev));
    const pulses = () => pushed.filter(e => e.reason === 'TOOL_ARGUMENT_ACTIVITY').map(e => e.snapshot);
    const snapshot = async () => {
      const result = await handler.handle({ id: 'snap', type: 'STATUS_SNAPSHOT', projectId });
      return (result.data as { sessions: { sessionId: string; toolInputAt?: number; events: unknown[] }[] }).sessions;
    };
    const run = vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn');
    try {
      await handler.handle({ id: 'open', type: 'PROJECT_OPEN_FOLDER', projectId,
        name: projectId, targetDir: makeTempDir('agent-idea-activity-proj-') });
      (handler as unknown as { credentials: { openai: string | null } }).credentials.openai = 'test-local';
      const initial = (await snapshot()).find(s => s.sessionId === sessionId)!.events.length;
      run.mockImplementationOnce(async function* (): AsyncGenerator<ModelEvent> {
        yield { type: 'tool_argument_activity' };
        yield { type: 'tool_argument_activity' };
        const active = await snapshot();
        expect(active.filter(s => s.toolInputAt)).toMatchObject([{ sessionId, toolInputAt: expect.any(Number) }]);
        expect(active.find(s => s.sessionId === sessionId)!.events).toHaveLength(initial);
        yield { type: 'completed', responseId: 'ok', outputText: 'OK', toolCalls: [] };
      });
      const ok = await handler.handle({ type: 'CHAT_SEND', id: 'chat', projectId, text: 'Status?' });
      expect(ok.ok).toBe(true);
      expect(pulses()).toEqual([
        { sessionId, toolInputAt: expect.any(Number) }, { sessionId, toolInputAt: expect.any(Number) },
        { sessionId, toolInputAt: null },
      ]);
      expect((await snapshot()).some(s => s.toolInputAt)).toBe(false);

      pushed.length = 0;
      run.mockImplementationOnce(async function* (): AsyncGenerator<ModelEvent> {
        yield { type: 'tool_argument_activity' };
        await handler.handle({ id: 'stop', type: 'CONTROL_STOP', projectId });
        expect((await snapshot()).some(s => s.toolInputAt)).toBe(false);
        yield { type: 'tool_argument_activity' };
        yield { type: 'error', code: 'STREAM_INTERRUPTED', message: 'interrupted', retryable: true };
      });
      const interrupted = await handler.handle({ type: 'CHAT_SEND', id: 'next', projectId, text: 'Any update?' });
      expect(interrupted.error).toContain('STREAM_INTERRUPTED');
      expect(pulses()).toEqual([{ sessionId, toolInputAt: expect.any(Number) }, { sessionId, toolInputAt: null }]);
      expect((await snapshot()).some(s => s.toolInputAt)).toBe(false);
      expect(readFileSync(join(root, 'settings.json'), 'utf8')).not.toContain('toolInputAt');
    } finally {
      run.mockRestore();
      handler.shutdown();
    }
  });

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

  it('defaults workspaceViewMode to deep and persists simple/advanced/deep changes across restart', async () => {
    const appDataRoot = makeTempDir('agent-idea-viewmode-data-');
    const h1 = new BackendIpcHandler(appDataRoot);

    const initial = await h1.handle({ id: 'vm-1', type: 'GET_APP_SETTINGS' });
    expect(initial.ok).toBe(true);
    expect((initial.data as { workspaceViewMode: string }).workspaceViewMode).toBe('deep');

    const setSimple = await h1.handle({ id: 'vm-2', type: 'SET_APP_SETTINGS', workspaceViewMode: 'simple' });
    expect(setSimple.ok).toBe(true);
    expect((setSimple.data as { workspaceViewMode: string }).workspaceViewMode).toBe('simple');
    h1.shutdown();

    const h2 = new BackendIpcHandler(appDataRoot);
    const afterRestart1 = await h2.handle({ id: 'vm-3', type: 'GET_APP_SETTINGS' });
    expect(afterRestart1.ok).toBe(true);
    expect((afterRestart1.data as { workspaceViewMode: string }).workspaceViewMode).toBe('simple');

    const setAdvanced = await h2.handle({ id: 'vm-4', type: 'SET_APP_SETTINGS', workspaceViewMode: 'advanced' });
    expect(setAdvanced.ok).toBe(true);
    expect((setAdvanced.data as { workspaceViewMode: string }).workspaceViewMode).toBe('advanced');
    h2.shutdown();

    const h3 = new BackendIpcHandler(appDataRoot);
    const afterRestart2 = await h3.handle({ id: 'vm-5', type: 'GET_APP_SETTINGS' });
    expect(afterRestart2.ok).toBe(true);
    expect((afterRestart2.data as { workspaceViewMode: string }).workspaceViewMode).toBe('advanced');
    h3.shutdown();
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

  it('isolates executor history and subsequent turns when an archived slot is replaced', async () => {
    const root = makeTempDir('agent-idea-slot-');
    const projectId = 'replaced';
    const initial = new BackendIpcHandler(root);
    await initial.handle({ id: 'open', type: 'PROJECT_OPEN_FOLDER', projectId,
      name: projectId, targetDir: makeTempDir('agent-idea-replaced-') });
    await initial.handle({ id: 'first', type: 'CHAT_SEND', projectId, text: 'First job' });
    initial.shutdown();
    const file = join(root, 'settings.json');
    const read = () => JSON.parse(readFileSync(file,'utf8'));
    const settings = read();
    const archived = settings.projectSessions[projectId].find((s: { role: string }) => s.role === 'executor');
    Object.assign(archived, { state: 'CLOSED', archived: true });
    writeFileSync(file, JSON.stringify(settings));

    // Each reopen starts a distinct job. Identical messages can reuse a persisted reply.
    async function resume(text: string) {
      const h = new BackendIpcHandler(root);
      try {
        expect((await h.handle({ id: 'open', type: 'PROJECT_REOPEN', projectId })).ok).toBe(true);
        const turn = await h.handle({ id: 'next', type: 'CHAT_SEND', projectId, text });
        expect(turn.ok).toBe(true);
        expect(turn.data).not.toMatchObject({ deduplicated: true });
        const snapshot = await h.handle({ id: 'status', type: 'STATUS_SNAPSHOT', projectId });
        return (snapshot.data as { sessions: Array<{role: string; sessionId: string; reuseCount: number;
          events: Array<{title: string}>}> }).sessions.filter(s => s.role === 'executor');
      } finally { h.shutdown(); }
    }
    const first = await resume('Create the board model');
    expect(first).toHaveLength(2);
    expect(first[0]?.events).toEqual(archived.events);
    expect(first[1]?.sessionId).not.toBe(archived.sessionId);
    expect(first[1]?.events.some(e => e.title.includes('HANDOFF'))).toBe(true);
    const reused = await resume('Add a game timer');
    expect(reused).toHaveLength(2);
    expect(reused[1]?.sessionId).toBe(first[1]?.sessionId);
    expect(reused[1]?.reuseCount).toBe(2);

    // Reproduce a legacy settings file in which both records had the same ID.
    const legacy = read();
    for (const slot of legacy.projectSessions[projectId]) if (slot.role === 'executor') {
      slot.sessionId = archived.sessionId;
      delete slot.executorSlotId;
    }
    writeFileSync(file, JSON.stringify(legacy));
    const recovered = await resume('Implement the reset button');
    expect(recovered).toHaveLength(2);
    expect(recovered[0]?.events).toEqual(archived.events);
    expect(recovered[1]?.sessionId).not.toBe(archived.sessionId);
    expect(recovered[1]?.reuseCount).toBe(3);
  });

  it('recovers orphaned RUNNING sessions on boot (warm pool -> IDLE, legacy -> CLOSED/archived)', async () => {
    const appDataRoot = makeTempDir('agent-idea-orphan-data-');
    const targetDir = makeTempDir('agent-idea-orphan-proj-');
    mkdirSync(targetDir, { recursive: true });

    const h1 = new BackendIpcHandler(appDataRoot);
    await h1.handle({
      id: 'o-open',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-orphan',
      name: 'orphan-demo',
      targetDir,
    });
    h1.shutdown();

    const settingsPath = join(appDataRoot, 'settings.json');
    const raw = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
      projectSessions?: Record<string, Array<Record<string, unknown>>>;
    };
    raw.projectSessions = {
      'proj-orphan': [
        {
          sessionId: 'coord-proj-orphan',
          projectId: 'proj-orphan',
          role: 'coordinator',
          state: 'RUNNING',
          archived: false,
          modelId: 'gpt-6.3-astra',
          modelSource: 'coordinator-auto',
          modelRationale: 'test',
          ownershipEpoch: 1,
          events: [],
        },
        {
          sessionId: 'rev-legacy-9999',
          projectId: 'proj-orphan',
          role: 'reviewer',
          state: 'RUNNING',
          archived: false,
          modelId: 'gpt-6.3-astra',
          modelSource: 'coordinator-auto',
          modelRationale: 'test',
          ownershipEpoch: 1,
          events: [],
        },
      ],
    };
    writeFileSync(settingsPath, JSON.stringify(raw, null, 2), 'utf8');

    const h2 = new BackendIpcHandler(appDataRoot);
    await h2.handle({ id: 'o-reopen', type: 'PROJECT_REOPEN', projectId: 'proj-orphan' });
    const snap = await h2.handle({ id: 'o-snap', type: 'STATUS_SNAPSHOT', projectId: 'proj-orphan' });
    expect(snap.ok).toBe(true);
    const sessions = (snap.data as { sessions: Array<{ sessionId: string; state: string; archived: boolean }> }).sessions;
    const warmCoord = sessions.find((s) => s.sessionId === 'coord-proj-orphan');
    const orphanRev = sessions.find((s) => s.sessionId === 'rev-legacy-9999');
    expect(warmCoord?.state).toBe('IDLE');
    expect(warmCoord?.archived).toBe(false);
    expect(orphanRev?.state).toBe('CLOSED');
    expect(orphanRev?.archived).toBe(true);
    h2.shutdown();
  });

  it('sanitizes legacy raw-JSON checklist subjects on PROJECT_REOPEN and syncs managed workspace files to source without .git/.agent-idea', async () => {
    const appDataRoot = makeTempDir('agent-idea-sync-data-');
    const sourceDir = makeTempDir('agent-idea-sync-src-');
    execFileSync('git', ['init', '-b', 'main', sourceDir]);
    execFileSync('git', ['-C', sourceDir, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', sourceDir, 'config', 'user.name', 'Test User']);
    writeFileSync(join(sourceDir, 'keep.txt'), 'original', 'utf8');
    execFileSync('git', ['-C', sourceDir, 'add', '.']);
    execFileSync('git', ['-C', sourceDir, 'commit', '-m', 'init']);

    const h1 = new BackendIpcHandler(appDataRoot);
    const openRes = await h1.handle({
      id: 'sy-open',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-sync',
      name: 'sync-demo',
      targetDir: sourceDir,
    });
    expect(openRes.ok).toBe(true);
    const managedRef = (openRes.data as { project: { source: { managedWorkspaceRef: string } } }).project.source.managedWorkspaceRef;

    // Seed a legacy corrupted JSON checklist directly on disk (via CHAT_SEND or runtime)
    const h1Internal = h1 as unknown as {
      runtimes: Map<string, { runtime: { commitDurableMutation: (...args: unknown[]) => Promise<void> } }>;
    };
    const rt = h1Internal.runtimes.get('proj-sync')!.runtime;
    await rt.commitDurableMutation('chk-bad', 'chk-bad', 'CHECKLIST_COMMITTED', 'conversation', {
      checklist: {
        id: 'chk-bad',
        subject: JSON.stringify({ checklistId: 'chk-bad', action: 'REVISE', change: { subject: 'Clean Minesweeper Title' } }),
        generation: 1,
        state: 'NEW',
      },
    });
    writeFileSync(join(managedRef, 'index.html'), '<h1>Starlight</h1>', 'utf8');
    mkdirSync(join(managedRef, '.agent-idea', 'docs'), { recursive: true });
    writeFileSync(join(managedRef, '.agent-idea', 'docs', 'internal.md'), 'internal', 'utf8');
    h1.shutdown();

    const h2 = new BackendIpcHandler(appDataRoot);
    const reopen = await h2.handle({ id: 'sy-reopen', type: 'PROJECT_REOPEN', projectId: 'proj-sync' });
    expect(reopen.ok).toBe(true);

    const snap = await h2.handle({ id: 'sy-snap', type: 'STATUS_SNAPSHOT', projectId: 'proj-sync' });
    const chk = (snap.data as { checklistsFull: Array<{ id: string; subject: string }> }).checklistsFull.find((c) => c.id === 'chk-bad');
    expect(chk?.subject).toBe('Clean Minesweeper Title');

    const syncRes = await h2.handle({ id: 'sy-sync', type: 'WORKSPACE_SYNC_TO_SOURCE', projectId: 'proj-sync' });
    expect(syncRes.ok).toBe(true);
    expect(readFileSync(join(sourceDir, 'index.html'), 'utf8')).toBe('<h1>Starlight</h1>');
    expect(readFileSync(join(sourceDir, 'keep.txt'), 'utf8')).toBe('original');
    expect((syncRes.data as { syncedFiles: string[] }).syncedFiles).not.toContain('.agent-idea/docs/internal.md');

    const layRes = await h2.handle({
      id: 'lay-detail',
      type: 'SET_PROJECT_UI_LAYOUT',
      projectId: 'proj-sync',
      layout: {
        activeGroupId: 'grp-main',
        mdiGroups: [
          {
            groupId: 'grp-main',
            activeTabId: 'tab-detail-chk',
            tabs: [
              { id: 'tab-mem', kind: 'memory', title: 'Memory', closable: true },
              {
                id: 'tab-detail-chk',
                kind: 'detail',
                title: 'Checklist: chk-bad',
                closable: true,
                detailKind: 'checklist',
                entityId: 'chk-bad',
              },
              {
                id: 'tab-detail-act',
                kind: 'detail',
                title: 'Activity #1',
                closable: true,
                detailKind: 'activity',
                sessionId: 'conv-proj-sync',
                entityId: 'conv-proj-sync:1',
                eventSeq: 1,
              },
            ],
          },
        ],
      },
    });
    expect(layRes.ok).toBe(true);
    h2.shutdown();
  });
});
