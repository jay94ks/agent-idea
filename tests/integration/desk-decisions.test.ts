import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { deskConditions, type ProjectRuntime } from '@agent-idea/runtime';
import { OpenAIResponsesProvider, type ModelTurnRequest, type ToolCallItem } from '@agent-idea/model-openai';
import { executeLiveToolCall } from '../../apps/backend/src/live-tool-runner.js';
import { CapabilityRegistry, SkillManager } from '@agent-idea/capabilities';
import { RealClock, type DeskRequest } from '@agent-idea/contracts';

const dirs: string[] = [];
function temp() {
  const path = mkdtempSync(join(tmpdir(), 'agent-desk-'));
  dirs.push(path);
  return path;
}
type Backend = {
  credentials: { openai: string | null };
  runtimes:Map<string,{runtime:ProjectRuntime}>;
  runningPipelines:Set<string>;
  runLiveProjectPipeline(id:string):Promise<void>;
};
const projectId = 'desk-project';
const handlers = new Set<BackendIpcHandler>();
function close(h:BackendIpcHandler) {
  (h as unknown as Backend).credentials.openai = null;
  h.shutdown();
  handlers.delete(h);
}
afterEach(() => {
  for (const h of handlers) close(h);
  vi.restoreAllMocks();
  for (const path of dirs.splice(0)) rmSync(path,{recursive:true,force:true});
});
async function open(data=temp(),reopen=false) {
  const h = new BackendIpcHandler(data);
  handlers.add(h);
  const opened = await h.handle(reopen ? {id:'reopen',type:'PROJECT_REOPEN',projectId} :
    {id:'open',type:'PROJECT_OPEN_FOLDER',projectId,name:projectId,targetDir:temp()});
  expect(opened.ok).toBe(true);
  const b = h as unknown as Backend;
  const rt = b.runtimes.get(projectId)!.runtime;
  return { h,b,rt,data,opened };
}
async function seed(rt:ProjectRuntime,id:string) {
  await rt.commitDurableMutation('c-'+id,id,'CHECKLIST_COMMITTED','controller',{
    checklist:{id,state:'NEW',generation:1,subject:id+' task',reasonId:'user-'+id},
  });
  await rt.commitDurableMutation('ms-'+id,'ms-'+id,'MILESTONE_UPSERTED','controller',{
    milestone:{id:'ms-'+id,state:'PLANNED',revision:1,targetChecklistGenerations:{[id]:1},dependencyIds:[],
      ownerCoordinatorId:'coord-'+projectId,ownershipEpoch:1,workGroupId:'wg-main'},
  });
}
function tool(name:string,args:object): ToolCallItem {
  return {name,callId:'call-'+name,argumentsJson:JSON.stringify(args),parsedArguments:args};
}
const ask = (widget:object) => tool('ui.render_widget',{widget});
const intake = tool('intake.propose',{proposal:{subject:'Build dashboard',activity:'IMPLEMENT'}});
const send = (h:BackendIpcHandler) => h.handle({ id:'send', type:'CHAT_SEND',projectId,
  text:'Please build a dashboard, but ask for a plan decision before starting.' });
const respond = (h:BackendIpcHandler,widgetId:string,response:object,pid=projectId) =>
  h.handle({id:'answer',type:'CHAT_RESPOND',projectId:pid,widgetId,response});
function provider(b:Backend, batches:ToolCallItem[][]) {
  const turns:ModelTurnRequest[] = [];
  vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('unexpected network'));
  vi.spyOn(OpenAIResponsesProvider.prototype,'runTurn').mockImplementation(async function* (request) {
    turns.push(structuredClone(request));
    const has = (name:string) => request.tools?.some(t=>t.name===name);
    const toolCalls = has('intake.propose') ? batches.shift() ?? [] :
      has('review.submit_verdict') && !request.input.some(i=>'type' in i) ?
        [tool('review.submit_verdict',{verdict:'PASS',summary:'verified by fixture'})] : [];
    yield {type:'completed' as const,responseId:'fixture',outputText:'fixture',toolCalls};
  });
  b.credentials.openai='fixture-no-network';
  return turns;
}

describe('Conversation decisions (INV-02, INV-03, INV-08, INV-12)', () => {
  it('demonstrates the real decision path without a provider and never delegates demo approvals', async () => {
    const {h,b,rt}=await open();
    expect((await h.handle({id:'demo', type:'CHAT_SEND', projectId, text:'/desk-demo'})).ok).toBe(true);
    const cards=Object.values(rt.getState().deskRequests!);
    expect(cards.map(c=>c.kind)).toEqual(['question','approval','plan-review']);
    const turns=provider(b,[]);
    for (const c of cards) {
      const answer=c.kind==='question' ? {decision:'answer', choice:c.options![0]} : {decision:'approve'};
      expect((await respond(h,c.id,answer)).ok).toBe(true);
    }
    expect(turns).toHaveLength(0);
    expect(rt.getState().checklists).toEqual({});
  });
  it('gives the question precedence over same-batch intake and the reminder, then continues only once', async () => {
    const {h,b,rt}=await open();
    const turns=provider(b,[[intake,ask({kind:'question',title:'어느 색?',options:['청색','백색']})],[]]);
    const result=await send(h);
    expect(result.ok).toBe(true);
    const [card]=Object.values(rt.getState().deskRequests!);
    expect(card?.kind).toBe('question');
    expect(turns).toHaveLength(1);
    expect(rt.getState().checklists).toEqual({});
    expect((await respond(h,card!.id,{decision:'approve'})).ok).toBe(false);
    expect((await respond(h,card!.id,{decision:'answer',choice:'녹색'})).ok).toBe(false);
    const two=await Promise.all([1,2].map(() => respond(h,card!.id,{decision:'answer',choice:'청색',comment:'상단'})));
    expect(two.filter(r=>r.ok)).toHaveLength(1);
    expect(turns).toHaveLength(2);
    expect(JSON.stringify(turns[1]?.input)).toContain('청색');
    expect(JSON.stringify(turns[1]?.input)).toContain('build a dashboard');
    expect(turns[1]?.instructions).not.toContain('청색');
    expect(rt.getState().checklists).toEqual({});
  });

  it('keeps legacy quick replies readable without nudging them into work', async () => {
    const {h,b,rt}=await open();
    const turns=provider(b,[[ask({kind:'actions',title:'Which layout?',
      actions:[{label:'Wide',actionType:'send-prompt',prompt:'Use the wide layout.'}]})],[]]);
    expect((await send(h)).ok).toBe(true);
    expect(turns).toHaveLength(2);
    expect(rt.getState().checklists).toEqual({});
    expect(rt.getState().deskRequests).toBeUndefined();
  });

  it('continues an approved proposal with the original user request and keeps decisions out of host grants', async () => {
    const {h,b,rt}=await open();
    const start=vi.spyOn(b,'runLiveProjectPipeline').mockResolvedValue();
    const turns=provider(b,[[ask({kind:'plan-review', title:'Review the dashboard', description:'First build the table.'})],[intake],[]]);
    expect((await send(h)).ok).toBe(true);
    const [card]=Object.values(rt.getState().deskRequests!);
    expect(start).not.toHaveBeenCalled();
    const approval=await respond(h,card!.id,{decision:'approve',comment:'Keep it compact.'});
    expect(approval.ok).toBe(true);
    expect(JSON.stringify(turns[1]?.input)).toContain('First build the table.');
    expect(Object.values(rt.getState().checklists).map(c=>c.reasonId)).toEqual([card!.sourceMessageId]);
    expect(start).toHaveBeenCalledTimes(1);
    const status=await h.handle({id:'status',type:'STATUS_SNAPSHOT',projectId});
    expect(status.data).toMatchObject({executionMode:'RESTRICTED'});
  });

  it('keeps scoped rejection and revision through restart and refuses forged or stale replies', async () => {
    const {h,b,rt,data}=await open();
    await seed(rt,'a'); await seed(rt,'b');
    const target={kind:'checklist',id:'a'};
    const turns=provider(b,[[
      ask({kind:'approval',title:'Proceed?',targets:[target]}),
      ask({kind:'plan-review',title:'계획 검토',description:'계획 원문',targets:[target]}),
      ask({kind:'question',title:'How?',targets:[{kind:'milestone',id:'ms-b'}]}),
    ]]);
    expect((await send(h)).ok).toBe(true);
    const [approval,plan,question]=Object.values(rt.getState().deskRequests!);
    expect(deskConditions(rt.getState()).milestones.get('ms-a')?.pendingDecisionIds).toHaveLength(2);
    expect((await respond(h,plan!.id,{decision:'revise'})).ok).toBe(false);
    expect((await respond(h,plan!.id,{decision:'approve',executionMode:'TRUSTED_HOST_EXECUTION'})).ok).toBe(false);
    expect((await respond(h,plan!.id,{decision:'revise',comment:'수정 부탁'})).ok).toBe(true);
    expect((await respond(h,approval!.id,{decision:'reject'})).ok).toBe(true);
    expect((await respond(h,question!.id,{decision:'answer',comment:' '})).ok).toBe(false);
    expect(turns).toHaveLength(1);
    close(h);
    const reopened=await open(data,true);
    expect(JSON.stringify(reopened.opened.data)).toContain('수정 부탁');
    expect(deskConditions(reopened.rt.getState()).checklists.get('a')?.rejectedDecisionIds).toHaveLength(2);
    expect((await respond(reopened.h,approval!.id,{decision:'approve'})).error).toContain('DESK_ALREADY_ANSWERED');
    expect((await reopened.h.handle({id:'other',type:'PROJECT_OPEN_FOLDER',projectId:'other',name:'other',targetDir:temp()})).ok).toBe(true);
    expect((await respond(reopened.h,question!.id,{decision:'answer',comment:'ok'},'other')).error).toContain('DESK_REQUEST_NOT_FOUND');
    await reopened.rt.commitDurableMutation('b2','b','CHECKLIST_GENERATION_BUMPED','conversation',{checklistId:'b',generation:2});
    expect((await respond(reopened.h,question!.id,{decision:'answer',comment:'ok'})).error).toContain('STALE_DESK_REQUEST');
    const snapshot = await reopened.h.handle({type:'STATUS_SNAPSHOT',projectId,id:'state'});
    expect(JSON.stringify(snapshot.data)).toContain('"stale":true');
  });

  it('runs unrelated work and resumes only the named milestone after the last condition', async () => {
    const {h,b,rt}=await open();
    await seed(rt,'a'); await seed(rt,'b');
    const turns=provider(b,[[
      ask({kind:'approval',title:'Go?',targets:[{kind:'milestone',id:'ms-a'}]}),
      ask({kind:'question',title:'Color?',targets:[{kind:'checklist',id:'a'}]}),
    ]]);
    expect((await send(h)).ok).toBe(true);
    const [approval,question]=Object.values(rt.getState().deskRequests!);
    await b.runLiveProjectPipeline(projectId);
    expect(rt.getState().milestones['ms-a']?.state).toBe('PLANNED');
    expect(rt.getState().milestones['ms-b']?.state).toBe('SUCCEEDED');
    await seed(rt,'unrelated');
    const count=turns.length;
    expect((await respond(h,approval!.id,{decision:'approve'})).ok).toBe(true);
    expect(turns).toHaveLength(count);
    expect((await respond(h,question!.id,{decision:'answer',comment:'cobalt'})).ok).toBe(true);
    await vi.waitFor(()=>expect(b.runningPipelines.has(projectId)).toBe(false),{timeout:15000});
    const resumed=turns.slice(count);
    expect(resumed.some(turn => turn.tools?.some(t=>t.name==='plan.propose'))).toBe(false);
    expect(JSON.stringify(resumed[0]?.input)).toContain('cobalt');
    expect(rt.getState().milestones['ms-a']?.state).toBe('SUCCEEDED');
    expect(rt.getState().milestones['ms-unrelated']?.state).toBe('PLANNED');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('allows only Conversation, rejects fabricated IDs and prevents replacement of held plans', async () => {
    const {rt}=await open();
    await seed(rt,'a');
    const registry = new CapabilityRegistry();
    const widgets:unknown[]=[];
    const context = {projectId,sessionId:'conv-'+projectId,workspaceRoot:temp(),runtime:rt,clock:new RealClock(),
      effectiveMode:'RESTRICTED' as const,registry,skillManager:new SkillManager(registry),
      deskSnapshot:rt.getState(),intakeSource:{id:'user',text:'ask'},onUiWidget:(w:unknown)=>widgets.push(w)};
    const card = {kind:'question',title:'Answer?',targets:[{kind:'milestone',id:'ms-a'}]};
    expect((await executeLiveToolCall({...context,role:'reporter'},ask(card))).ok).toBe(false);
    expect((await executeLiveToolCall({...context,role:'conversation'},ask({...card,id:'forged'}))).ok).toBe(false);
    expect((await executeLiveToolCall({...context,role:'conversation'},ask({...card,targets:[{kind:'checklist',id:'missing'}]}))).ok).toBe(false);
    expect((await executeLiveToolCall({...context,role:'conversation'},ask(card))).ok).toBe(true);
    expect(widgets).toHaveLength(1);
    const replace = tool('plan.propose',{proposal:{milestones:[{id:'other',checklistIds:['a']}]}});
    expect((await executeLiveToolCall({...context,role:'coordinator'},replace)).ok).toBe(false);
    expect(rt.getState().milestones.other).toBeUndefined();
    const request=widgets[0] as DeskRequest;
    await rt.commitDurableMutation('ms-revision','ms-a','MILESTONE_UPSERTED','controller',
      {milestone:{...rt.getState().milestones['ms-a'], revision:2}});
    expect(deskConditions(rt.getState()).milestones.has('ms-a')).toBe(false);
    expect(request.targets[0]?.revision).toBe(1);
  });
});
