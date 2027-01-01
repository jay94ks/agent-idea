import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as models from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

const dirs:string[] = [];
const handlers:BackendIpcHandler[] = [];
const projectId = 'claude-limit';
const model = 'claude-sonnet-5-6';
function temp() {
  const path = mkdtempSync(join(tmpdir(),'claude-limit-'));
  dirs.push(path);
  return path;
}
afterEach(() => {
  for (const h of handlers.splice(0)) h.shutdown();
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir,{force:true,recursive:true});
});

type Backend = {
  credentials: {anthropic:string|null};
  runtimes:Map<string,{runtime:ProjectRuntime}>;
  runLiveProjectPipeline(id:string):Promise<void>;
  runLiveRoleSession(params:Record<string,unknown>):Promise<{
    error?:string; replyText:string; totalInputTokens:number;
    steps:Array<{label:string; status:string}>;
  }>;
};
async function fixture(maxOutputTokens=64_000) {
  vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('No network'));
  vi.spyOn(models,'fetchAnthropicModelCatalog').mockResolvedValue({
    fromLiveApi:true,error:undefined,
    models:models.ANTHROPIC_FALLBACK_MODELS.map(m=>({...m,maxOutputTokens})),
  });
  const h = new BackendIpcHandler(temp());
  handlers.push(h);
  expect((await h.handle({type:'SET_ANTHROPIC_API_KEY',id:'key',apiKey:'sk-ant-local-test'})).ok).toBe(true);
  const open = await h.handle({type:'PROJECT_OPEN_FOLDER',id:'open',projectId,name:projectId,targetDir:temp()});
  expect(open.ok).toBe(true);
  const workspace=(open.data as {project:{source:{managedWorkspaceRef:string}}}).project.source.managedWorkspaceRef;
  const backend=h as unknown as Backend;
  const run=(params:Record<string,unknown>={})=>backend.runLiveRoleSession({
    projectId,role:'executor',overrideModelId:model,sessionId:'exec-test',maxRounds:3,
    latestTurn:'Implement the original fighter controls.',assignmentCurrent:()=>true,...params,
  });
  return {backend,workspace,run};
}

function call(name:string,callId:string,args:object):models.ToolCallItem {
  return {name,callId,argumentsJson:JSON.stringify(args),parsedArguments:args};
}
const incomplete = {type:'incomplete' as const,reason:'max_tokens'};
const discarded = call('workspace.write','partial',{path:'partial.txt',content:'must never run'});

describe('Claude executor output window',()=>{
  it('keeps two completed imports and user evidence, discards the truncated turn and saves one small file',async()=>{
    const {run,workspace}=await fixture();
    const inputs:models.ModelTurnRequest[]=[];
    const readAssignedModel=vi.fn((id:string)=>Buffer.from('fixture asset '+id));
    const feedback={takeForInput:vi.fn().mockReturnValueOnce(['original reference']).mockReturnValueOnce([])
      .mockReturnValueOnce(['new reference']).mockReturnValue([])};
    vi.spyOn(models.AnthropicMessagesProvider.prototype,'runTurn').mockImplementation(async function* (request) {
      inputs.push(structuredClone(request));
      yield {type:'usage' as const,inputTokens:100,outputTokens:50,cachedTokens:20};
      if (inputs.length===2) {
        yield {type:'text_delta' as const,delta:'truncated secret'};
        yield {type:'tool_call_ready' as const,call:discarded};
        yield incomplete;
        return;
      }
      const toolCalls=inputs.length===1 ? ['a','b'].map(id=>call('attachments.import_model',id,
        {id,path:'assets/'+id+'.glb'})) : [call('workspace.write','ok',{path:'input.js',content:'export const start = true;'})];
      yield {type:'completed' as const,responseId:'mock',outputText:'',toolCalls};
    });
    const result=await run({readAssignedModel,feedback,requiresEdit:true,workingContext:'source request #1'});
    expect(result.error).toBeUndefined();
    expect(result.totalInputTokens).toBe(300);
    expect(inputs.map(r=>r.maxOutputTokens)).toEqual([32768,32768,32768]);
    expect(readAssignedModel).toHaveBeenCalledTimes(2);
    const retry=inputs[2]!.input;
    expect(retry.filter(i=>'type' in i && i.type==='function_call_output')).toHaveLength(2);
    for (const marker of ['original reference','new reference','source request #1','max_tokens','one small']) {
      expect(JSON.stringify(retry)).toContain(marker);
    }
    expect(JSON.stringify(retry)).not.toContain('truncated secret');
    expect(JSON.stringify(retry)).not.toContain('partial.txt');
    expect(existsSync(join(workspace,'partial.txt'))).toBe(false);
    expect(readFileSync(join(workspace,'input.js'),'utf8')).toBe('export const start = true;');
    expect(result.steps.map(s=>[s.label,s.status])).toEqual([
      ['attachments.import_model','done'],['attachments.import_model','done'],['workspace.write','done'],
    ]);
  });

  it('stays within the advertised limit, remaining rounds, role, credential and assignment',async()=>{
    const {run,backend}=await fixture(9000);
    let current=true;
    let mode='max_tokens';
    const requests:models.ModelTurnRequest[]=[];
    vi.spyOn(models.AnthropicMessagesProvider.prototype,'runTurn').mockImplementation(async function* (request) {
      requests.push(request);
      if (mode==='stale') current=false;
      if (mode==='revoke') backend.credentials.anthropic=null;
      yield mode==='pause' ? {type:'incomplete' as const,reason:'pause_turn'} : incomplete;
    });
    for (const [value,opts] of [
      ['max_tokens',{maxRounds:1}],['max_tokens',{role:'reviewer'}],['pause',{}],
      ['stale',{assignmentCurrent:()=>current}],['revoke',{}],
    ] as const) {
      mode=value;
      const before=requests.length;
      expect((await run(opts)).error).toContain('INCOMPLETE_RESPONSE');
      expect(requests.length-before).toBe(1);
    }
    expect(requests[0]?.maxOutputTokens).toBe(9000);
    expect(requests[1]?.maxOutputTokens).toBeUndefined();
  });

  it('blocks a repeated cutoff without a HANDOFF, review, or another assignment',async()=>{
    const {backend}=await fixture();
    const runtime=backend.runtimes.get(projectId)!.runtime;
    await runtime.commitDurableMutation('c','c','CHECKLIST_COMMITTED','controller',{
      checklist:{id:'c',subject:'Fighter',generation:1,state:'NEW',reasonId:'source',requiresSourceChange:true},
    });
    await runtime.commitDurableMutation('m','m','MILESTONE_UPSERTED','controller',{
      milestone:{id:'m',title:'Implement fighter',state:'PLANNED',revision:1,dependencyIds:[],
        targetChecklistGenerations:{c:1},ownerCoordinatorId:'coord-'+projectId,ownershipEpoch:1,workGroupId:'wg'},
    });
    let exec=0,review=0;
    vi.spyOn(models.AnthropicMessagesProvider.prototype,'runTurn').mockImplementation(async function* (request) {
      if (request.tools?.some(t=>t.name==='execution.checkpoint')) {
        exec++;
        yield incomplete;
        return;
      }
      if (request.tools?.some(t=>t.name==='review.submit_verdict')) review++;
      yield {type:'completed' as const,responseId:'other',outputText:'ok',toolCalls:[]};
    });
    await backend.runLiveProjectPipeline(projectId);
    const m=runtime.getState().milestones.m;
    expect(exec).toBe(2);
    expect(review).toBe(0);
    expect(m).toMatchObject({state:'BLOCKED',liveAttemptCount:1});
    expect(m?.handoffRef).toBeUndefined();
    expect(m?.reviewVerdict).toBeUndefined();
    expect(runtime.getState().checklists.c?.state).not.toBe('DONE');
    expect(fetch).not.toHaveBeenCalled();
  });
});
