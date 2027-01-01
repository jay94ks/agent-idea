import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIResponsesProvider, type ModelTurnRequest, type ToolCallItem } from '@agent-idea/model-openai';
import { FakeClock, type MilestoneRecord } from '@agent-idea/contracts';
import { PersistenceWorker, SqliteStore } from '@agent-idea/persistence';
import { FakeEffectAdapter, ProjectRuntime } from '@agent-idea/runtime';
import { AssignmentFeedback } from '../../apps/backend/src/assignment-feedback.js';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

const roots: string[] = [];
const root = () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisory-test-'));
  roots.push(dir);
  return dir;
};
const stores: SqliteStore[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of stores.splice(0)) db.close();
  for (const dir of roots.splice(0)) rmSync(dir, { force: true, recursive: true });
});

const excerpt = 'assets/luna.glb는 EXT_meshopt_compression입니다. Windows에 Node와 Edge가 있습니다.';
const source = { id: 'source-1', text: '현재 구현 요구와 배정은 유지하고 새 체크리스트나 재계획 없이 현 실행자에게 참고로 전달해 주세요. ' + excerpt + ' build 안내 끝.' };

async function seed(runtime: ProjectRuntime, id = 'ms', state: MilestoneRecord['state'] = 'RUNNING') {
  await runtime.commitDurableMutation('seed-c', 'c', 'CHECKLIST_COMMITTED', 'controller', {
    checklist: { id: 'c', subject: 'Vulkan', state: 'NEW', reasonId: 'initial', generation: 1 },
  });
  await runtime.commitDurableMutation('seed-' + id, id, 'MILESTONE_UPSERTED', 'controller', {
    milestone: { id, revision: 1, ownerCoordinatorId: 'coord-' + runtime.projectId, ownershipEpoch: 1,
      workGroupId: 'wg-main', targetChecklistGenerations: { c: 1 }, dependencyIds: [], state, assignedSessionId: 'exec-' + id },
  });
  return runtime.getState().milestones[id]!;
}

async function setup() {
  const db = new SqliteStore(join(root(), 'state.sqlite'));
  stores.push(db);
  const clock = new FakeClock(1_700_000_000_000);
  const writer = new PersistenceWorker(db, clock);
  const rt = new ProjectRuntime('a', 'epoch', clock, db, writer, new FakeEffectAdapter(), {
    applicationMaxTokens: 100_000, projectMaxTokens: 80_000, workGroupMaxTokens: 40_000,
    executionMaxTokens: 30_000, controlReservedTokens: 10_000,
  });
  const notice = vi.fn();
  const ms = await seed(rt);
  const slot = new AssignmentFeedback(rt, ms, () => true, notice);
  return { db, writer, clock, rt, notice, ms, slot, forward: AssignmentFeedback.pin(rt, [slot], source) };
}

describe('Scoped user references during live work', () => {
  it('commits provenance before routing, preserves other mail and deduplicates by assignment', async () => {
    const { db, rt, slot, forward, notice } = await setup();
    rt.router.send('peer','coord-a','QUESTION',{}, { id: 'unrelated' });
    const receipt = await forward({ excerpt });
    expect(receipt).toMatchObject({ sourceMessageId: source.id, status: 'QUEUED' });
    expect(await forward({ excerpt })).toEqual(receipt);
    expect(notice).toHaveBeenCalledWith('coord-a',receipt);
    expect(rt.router.getOrdinaryDepth('coord-a')).toBe(2);
    const logged = db.readJournalTail('a',0).map(row => row.event).filter(e => e.kind === 'USER_FEEDBACK');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ sourceId:'conv-a',durability:'DURABLE',
      payload:{ milestoneId:'ms',ownerCoordinatorId:'coord-a',assignedSessionId:'exec-ms',generationVector:{ c:1 } } });
    expect(JSON.stringify(logged)).not.toContain(excerpt);
    expect(slot.takeForInput()).toEqual([expect.stringContaining(excerpt)]);
    expect(notice).toHaveBeenCalledWith('exec-ms', expect.objectContaining({status:'INCLUDED_IN_INPUT'}));
    expect((await forward({ excerpt })).status).toBe('INCLUDED_IN_INPUT');
    expect(slot.takeForInput()).toEqual([]);
    expect(rt.router.drainOrdinary('coord-a').map(e=>e.id)).toEqual(['unrelated']);
    expect(rt.getState().checklists.c?.generation).toBe(1);
    expect(Object.keys(rt.getState().milestones)).toEqual(['ms']);
  });

  it('rejects forged, ambiguous, cross-project and unsafe references', async () => {
    const { rt, slot, forward } = await setup();
    const second = new AssignmentFeedback(rt,await seed(rt,'ms2'),()=>true,vi.fn());
    const parallel = AssignmentFeedback.pin(rt,[slot,second],source);
    await expect(parallel({excerpt})).rejects.toThrow('AMBIGUOUS');
    await expect(forward({excerpt:'invented'})).rejects.toThrow('UNSAFE');
    await expect(forward({excerpt,to:'exec-ms2'})).rejects.toThrow('INVALID');
    await expect(forward({excerpt,milestoneId:'ms2'})).rejects.toThrow('NO_ACTIVE');
    const foreign = await setup();
    await expect(AssignmentFeedback.pin(foreign.rt,[slot],source)({excerpt})).rejects.toThrow('NO_ACTIVE');
    const key = {id:'secret',text:'Bearer fixtureabcdefgh'};
    await expect(AssignmentFeedback.pin(rt,[slot],key)({excerpt:key.text})).rejects.toThrow('UNSAFE');
    await parallel({excerpt,milestoneId:'ms2'});
    expect(slot.takeForInput()).toEqual([]);
    expect(second.takeForInput()).toHaveLength(1);
  });

  it.each(['stop','replace','revision','close','owner'])('expires a queued message on %s', async change => {
    const { rt, slot, forward, notice } = await setup();
    await forward({excerpt});
    if (change === 'stop') await rt.admitStopControl('*');
    if (change === 'replace') await seed(rt);
    if (change === 'revision') await rt.commitDurableMutation('rev','c','CHECKLIST_GENERATION_BUMPED','controller',{checklistId:'c',generation:2});
    if (change === 'owner') await rt.assignScopeOwner('wg-main','new-owner');
    if (change === 'close') slot.close();
    expect(slot.takeForInput()).toEqual([]);
    expect(rt.router.getOrdinaryDepth('coord-a')).toBe(0);
    expect(notice).toHaveBeenCalledWith('coord-a',expect.objectContaining({status:'EXPIRED'}));
    await expect(forward({excerpt})).rejects.toThrow('STALE');
  });

  it('does not publish a receipt after uncertain commit or when an ordinary mailbox is full',async()=>{
    const {writer, clock, rt, forward, slot} = await setup();
    writer.setFaults({dropNextAcks:1});
    const queued = forward({excerpt});
    clock.advanceBy(1001);
    await expect(queued).rejects.toThrow('COMMIT_ACK_TIMEOUT');
    expect(rt.router.getOrdinaryDepth('coord-a')).toBe(0);
    expect(slot.takeForInput()).toEqual([]);
    const busy = await setup();
    for (let i=0;i<32;i++) busy.rt.router.send('peer','coord-a','QUESTION',{}, {id:'q'+i});
    await expect(busy.forward({excerpt})).rejects.toThrow('MAILBOX_FULL');
    expect(busy.slot.takeForInput()).toEqual([]);
    expect(busy.rt.router.getOrdinaryDepth('coord-a')).toBe(32);
  });

  it('routes a Korean CHAT_SEND into the next Executor input without new work or a nudge', async () => {
    const h = new BackendIpcHandler(root());
    const projectId = 'feedback-project';
    const backend = h as unknown as {
      credentials: { openai: string | null };
      runtimes: Map<string, { runtime: ProjectRuntime }>;
      runLiveProjectPipeline(id: string): Promise<void>;
    };
    const call = (name:string, args:object): ToolCallItem => ({
      name, callId:'call-'+name, argumentsJson:JSON.stringify(args), parsedArguments:args,
    });
    const executorInputs: ModelTurnRequest[] = [];
    const conversationInputs: ModelTurnRequest[] = [];
    let plans = 0;
    try {
      expect((await h.handle({id:'open', type:'PROJECT_OPEN_FOLDER', projectId, name:projectId, targetDir:root()})).ok).toBe(true);
      const rt = backend.runtimes.get(projectId)!.runtime;
      await seed(rt,'ms','PLANNED');
      const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network'));
      vi.spyOn(OpenAIResponsesProvider.prototype,'runTurn').mockImplementation(async function* (request) {
        const offers = (name:string) => request.tools?.some(t=>t.name===name);
        const toolCalls: ToolCallItem[] = [];
        if (offers('plan.propose')) plans++;
        if (offers('intake.propose')) {
          conversationInputs.push(structuredClone(request));
          if (conversationInputs.length===1) toolCalls.push(call('feedback.forward',{ excerpt }));
        } else if (offers('execution.checkpoint')) {
          executorInputs.push(structuredClone(request));
          if (executorInputs.length===1) {
            const reply = await h.handle({id:'note',type:'CHAT_SEND',projectId,text:source.text});
            expect(reply.ok).toBe(true);
            toolCalls.push(call('documents.list',{}));
          }
        } else if (offers('review.submit_verdict') && !request.input.some(row=>'type' in row)) {
          toolCalls.push(call('review.submit_verdict',{verdict:'PASS',summary:'fixture'}));
        }
        yield {type:'completed' as const, responseId:'fixture', outputText:'fixture', toolCalls};
      });
      backend.credentials.openai = 'fixture-no-network';
      await backend.runLiveProjectPipeline(projectId);
      expect(plans).toBe(1);
      expect(conversationInputs).toHaveLength(2);
      const receipt = conversationInputs[1]!.input.find(row=>'type' in row && row.type==='function_call_output');
      expect(receipt && 'output' in receipt && JSON.parse(receipt.output)).toMatchObject({
        status:'QUEUED', acknowledged:false, milestoneId:'ms',
      });
      expect(executorInputs).toHaveLength(2);
      const second = executorInputs[1]!;
      expect(second.instructions).not.toContain(excerpt);
      expect(second.input.at(-1)).toMatchObject({role:'user',content:expect.stringContaining(excerpt)});
      expect(JSON.stringify(second.input)).not.toContain('build 안내 끝');
      expect(Object.keys(rt.getState().checklists)).toEqual(['c']);
      expect(rt.getState().checklists.c?.generation).toBe(1);
      expect(network).not.toHaveBeenCalled();
    } finally {
      backend.credentials.openai = null;
      h.shutdown();
    }
  });
});
