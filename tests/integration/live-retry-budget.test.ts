import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { FakeClock, type MilestoneRecord } from '@agent-idea/contracts';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { executeLiveToolCall } from '../../apps/backend/src/live-tool-runner.js';
import { handoffPath, liveAttempts } from '../../apps/backend/src/live-evidence.js';

const dirs: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'live-retry-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

const projectId = 'retry-budget';
type Turn = { role: string; latestTurn: string; workingContext: string };
type Pipeline = {
  credentials: { openai: string | null };
  runtimes: Map<string, { runtime: ProjectRuntime }>;
  runLiveProjectPipeline(id: string): Promise<void>;
  runLiveRoleSession(params: Turn): Promise<unknown>;
};

const milestone = (id: string, target: string, dependencyIds: string[] = []): MilestoneRecord => ({
  id, state: 'PLANNED', revision: 1, ownerCoordinatorId: 'coord-' + projectId, ownershipEpoch: 1,
  workGroupId: 'wg-main', dependencyIds, targetChecklistGenerations: { [target]: 1 },
});

describe('Live corrective attempt admission (INV-02, INV-03, INV-09, INV-12)', () => {
  it('blocks the fifth-wave second PARTIAL immediately and leaves unrelated work alone on restart', async () => {
    const data = temp(), targetDir = temp();
    const turns: Turn[] = [];
    const attach = (handler: BackendIpcHandler) => {
      const pipeline = handler as unknown as Pipeline;
      vi.spyOn(pipeline, 'runLiveRoleSession').mockImplementation(async turn => {
        turns.push(turn);
        const verdict = turn.latestTurn.includes('ms-v3-1') ? 'PARTIAL' : 'PASS';
        return {
          modelId: 'fixture', totalInputTokens: 0, totalCachedTokens: 0, replyText: turn.role, steps: [],
          ...(turn.role === 'reviewer' ? { reviewVerdict: { verdict, summary: 'fixture' } } : {}),
        };
      });
      pipeline.credentials.openai = 'fixture-no-network';
      return { pipeline, runtime: pipeline.runtimes.get(projectId)!.runtime };
    };

    const first = new BackendIpcHandler(data);
    try {
      expect((await first.handle({id:'open',type:'PROJECT_OPEN_FOLDER',projectId,name:projectId,targetDir})).ok).toBe(true);
      const { pipeline, runtime } = attach(first);
      await runtime.commitDurableMutation('initial', 'fx', 'CHECKLIST_COMMITTED', 'controller', {
        checklist: { id: 'fx', subject: 'Loss animation', reasonId: 'source-1', generation: 1, state: 'NEW' },
      });
      const chain = ['board','model','shader','ms-v3-1'];
      for (const [i,id] of chain.entries()) {
        await runtime.commitDurableMutation('seed-'+id,id,'MILESTONE_UPSERTED','controller',{
          milestone:milestone(id,'fx', i ? [chain[i-1]!] : []),
        });
      }
      await pipeline.runLiveProjectPipeline(projectId);
      const state = runtime.getState();
      expect(turns.filter(t=>t.role==='executor')).toHaveLength(5);
      expect(turns.filter(t=>t.role==='executor').at(-1)?.workingContext).toContain('CORRECTIVE ATTEMPT (2/2)');
      expect(state.milestones['ms-v3-1']).toMatchObject({ state:'BLOCKED', reviewVerdict:'PARTIAL', liveAttemptCount:2 });
      expect(state.checklists.fx?.state).not.toBe('DONE');
      // A legacy final-wave failure persisted the Controller-generated handoff but no counter.
      await runtime.commitDurableMutation('legacy','ms-v3-1','MILESTONE_UPSERTED','controller',{
        milestone:{ ...state.milestones['ms-v3-1'], state:'FAILED', liveAttemptCount:undefined },
      });
    } finally {
      (first as unknown as Pipeline).credentials.openai = null;
      first.shutdown();
    }

    turns.length = 0;
    const reopened = new BackendIpcHandler(data);
    try {
      expect((await reopened.handle({id:'reload',type:'PROJECT_REOPEN',projectId})).ok).toBe(true);
      const { pipeline, runtime } = attach(reopened);
      expect(runtime.getState().milestones['ms-v3-1']).toMatchObject({state:'BLOCKED',liveAttemptCount:2,reviewVerdict:'PARTIAL'});
      await runtime.commitDurableMutation('unrelated','dialog','CHECKLIST_COMMITTED','controller',{
        checklist:{ id:'dialog',subject:'Fix error dialog',reasonId:'source-2',generation:1,state:'NEW' },
      });
      const registry = new CapabilityRegistry();
      const propose = (id:string,checklistIds?:string[]) => executeLiveToolCall({
        projectId,sessionId:'coord-'+projectId,role:'coordinator',workspaceRoot:targetDir,effectiveMode:'RESTRICTED',
        runtime,registry,skillManager:new SkillManager(registry),clock:new FakeClock(123),
      },{name:'plan.propose',callId:id,argumentsJson:'{}',parsedArguments:{proposal:{milestones:[{id,checklistIds}]}}});
      expect((await propose('renamed',['fx'])).output).toContain('LIVE_ATTEMPT_LIMIT_REACHED');
      expect((await propose('ms-v4-1')).ok).toBe(true);
      expect(runtime.getState().milestones['ms-v4-1']?.targetChecklistGenerations).toEqual({dialog:1});
      await pipeline.runLiveProjectPipeline(projectId);
      const calls = turns.filter(t=>t.role==='executor');
      expect(calls).toHaveLength(1);
      expect(calls[0]?.workingContext).toContain('Assigned Milestone: ms-v4-1');
      expect(runtime.getState().milestones['ms-v3-1']?.state).toBe('BLOCKED');
      expect(runtime.getState().checklists.dialog?.state).toBe('DONE');

      // A genuine user revision can schedule fresh work in the new generation.
      await runtime.commitDurableMutation('revision','fx','CHECKLIST_GENERATION_BUMPED','controller',{
        checklistId:'fx', generation:2, state:'REFORM',
      });
      expect((await propose('new-fx',['fx'])).ok).toBe(true);
      turns.length=0;
      await pipeline.runLiveProjectPipeline(projectId);
      expect(turns.filter(t=>t.role==='executor')).toHaveLength(1);
      expect(runtime.getState().milestones['new-fx']).toMatchObject({
        state:'SUCCEEDED',targetChecklistGenerations:{fx:2},liveAttemptCount:1,
      });
    } finally {
      (reopened as unknown as Pipeline).credentials.openai = null;
      reopened.shutdown();
    }
  });

  it('counts legacy orphans without charging an extra attempt for completed handoffs', () => {
    const old = milestone('old','fx');
    const handoffRef = handoffPath(old.id,'slot',1,900);
    expect(liveAttempts({...old,state:'RUNNING'})).toBe(1);
    expect(liveAttempts({...old,state:'RUNNING',handoffRef})).toBe(2);
    expect(liveAttempts({...old,state:'VERIFYING',handoffRef})).toBe(1);
    expect(liveAttempts({...old,state:'FAILED',handoffRef})).toBe(1);
    expect(liveAttempts({...old,state:'VERIFYING',liveAttemptCount:2})).toBe(2);
  });
});
