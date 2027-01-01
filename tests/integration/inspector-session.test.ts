import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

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

describe('Non-Participating Read-Only Inspector Diagnostic Session', () => {
  it('stays outside projectSessions/projectMessages, persists chat, and forwards advisory escalations to Coordinator', async () => {
    const appDataRoot = makeTempDir('agent-idea-insp-data-');
    const targetDir = makeTempDir('agent-idea-insp-proj-');
    mkdirSync(targetDir, { recursive: true });

    const h1 = new BackendIpcHandler(appDataRoot);
    const openRes = await h1.handle({
      id: 'io-1',
      type: 'PROJECT_OPEN_FOLDER',
      projectId: 'proj-insp',
      name: 'insp-demo',
      targetDir,
    });
    expect(openRes.ok).toBe(true);
    const managedRef = (openRes.data as { project: { source: { managedWorkspaceRef: string } } }).project.source
      .managedWorkspaceRef;

    // Seed normal project work turn so Inspector has sessions to inspect
    const workTurn = await h1.handle({
      id: 'io-chat',
      type: 'CHAT_SEND',
      projectId: 'proj-insp',
      text: 'Build diagnostic target app',
    });
    expect(workTurn.ok).toBe(true);

    const beforeSnap = await h1.handle({ id: 'io-snap-1', type: 'STATUS_SNAPSHOT', projectId: 'proj-insp' });
    const beforeSessions = (beforeSnap.data as { sessions: Array<{ sessionId: string }> }).sessions;
    const beforeMsgCount = (beforeSnap.data as { messages: unknown[] }).messages.length;

    // Run Inspector side-channel chat (non-participating, read-only)
    const inspRes = await h1.handle({
      id: 'io-insp-1',
      type: 'INSPECTOR_CHAT_SEND',
      projectId: 'proj-insp',
      text: 'Diagnose all sessions and cache efficiency',
    });
    expect(inspRes.ok).toBe(true);
    const inspData = inspRes.data as {
      messages: Array<{ role: string; text: string }>;
      health: { totalSessions: number };
      meta: { turns: number };
    };
    expect(inspData.messages).toHaveLength(2);
    expect(inspData.messages[1]?.text).toContain('Runtime Diagnostic Summary');
    expect(inspData.health.totalSessions).toBe(beforeSessions.length);
    expect(inspData.meta.turns).toBe(1);

    // Inspector MUST NOT appear in projectSessions or projectMessages
    const afterSnap = await h1.handle({ id: 'io-snap-2', type: 'STATUS_SNAPSHOT', projectId: 'proj-insp' });
    const afterSessions = (afterSnap.data as { sessions: Array<{ sessionId: string }> }).sessions;
    const afterMsgCount = (afterSnap.data as { messages: unknown[] }).messages.length;
    expect(afterSessions.map((s) => s.sessionId)).toEqual(beforeSessions.map((s) => s.sessionId));
    expect(afterSessions.some((s) => s.sessionId.includes('inspector'))).toBe(false);
    expect(afterMsgCount).toBe(beforeMsgCount);

    // Forward diagnostic escalation to Coordinator (queued)
    const fwdQueued = await h1.handle({
      id: 'io-fwd-1',
      type: 'INSPECTOR_FORWARD_TO_COORDINATOR',
      projectId: 'proj-insp',
      title: 'Cache warm-up recommendation',
      summary: 'Reuse executor slots across consecutive waves to maintain higher prefix cache hit rates.',
      suggestedActions: ['Keep executor slots warm', 'Check promptCacheKey stability'],
      relatedIds: ['exec-proj-insp-slot-1'],
      wakeCoordinator: false,
    });
    expect(fwdQueued.ok).toBe(true);
    const esc1 = (fwdQueued.data as { escalation: { docRef: string; status: string } }).escalation;
    expect(esc1.status).toBe('QUEUED');
    expect(existsSync(join(managedRef, esc1.docRef))).toBe(true);
    expect(readFileSync(join(managedRef, esc1.docRef), 'utf8')).toContain('ADVISORY');

    // Forward with wakeCoordinator: true (deterministic ack)
    const fwdWake = await h1.handle({
      id: 'io-fwd-2',
      type: 'INSPECTOR_FORWARD_TO_COORDINATOR',
      projectId: 'proj-insp',
      title: 'Review stale docs',
      summary: 'Sync checklist doc generation with runtime state.',
      suggestedActions: ['Update checklists/*.md header'],
      wakeCoordinator: true,
    });
    expect(fwdWake.ok).toBe(true);
    const esc2 = (fwdWake.data as { escalation: { status: string; coordinatorReplyPreview?: string } }).escalation;
    expect(esc2.status).toBe('DELIVERED_TO_COORDINATOR');
    expect(esc2.coordinatorReplyPreview).toContain('Acknowledged');

    // Coordinator session received the escalation events
    const coordSnap = await h1.handle({ id: 'io-snap-3', type: 'STATUS_SNAPSHOT', projectId: 'proj-insp' });
    const coordSess = (
      coordSnap.data as { sessions: Array<{ sessionId: string; events: Array<{ title: string }> }> }
    ).sessions.find((s) => s.sessionId === 'coord-proj-insp');
    expect(coordSess?.events.some((e) => e.title.includes('Diagnostic Escalation'))).toBe(true);
    h1.shutdown();

    // Persistence across backend restart
    const h2 = new BackendIpcHandler(appDataRoot);
    await h2.handle({ id: 'io-reopen', type: 'PROJECT_REOPEN', projectId: 'proj-insp' });
    const restored = await h2.handle({ id: 'io-get', type: 'INSPECTOR_GET_STATE', projectId: 'proj-insp' });
    expect(restored.ok).toBe(true);
    expect((restored.data as { messages: unknown[] }).messages).toHaveLength(2);
    expect((restored.data as { escalations: unknown[] }).escalations).toHaveLength(2);
    h2.shutdown();
  });
});
