import { mkdtempSync, rmSync, writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as models from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import type { ProjectContext } from '../../apps/backend/src/project-context.js';
import { createProviderKeyBridge } from '../../apps/desktop/src-electron/main.js';

const roots: string[] = [], handlers: BackendIpcHandler[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'context-'));
  roots.push(dir);
  return dir;
}
afterEach(() => {
  for (const handler of handlers.splice(0)) handler.shutdown();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const projectId = 'context';
const done = { type:'completed' as const, responseId:'1', toolCalls:[], outputText:'Independent recommendation' };
const usage = { type:'usage' as const, inputTokens:68, outputTokens:12, cachedTokens:0 };
async function setup() {
  const root = temp(), targetDir = temp();
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline only'));
  vi.spyOn(models,'fetchAnthropicModelCatalog').mockResolvedValue({
    models:models.ANTHROPIC_FALLBACK_MODELS, fromLiveApi:true, error:undefined,
  });
  const turns = vi.spyOn(models.AnthropicMessagesProvider.prototype, 'runTurn')
    .mockImplementation(async function* () { yield usage; yield done; });
  const events: string[] = [];
  const handler = new BackendIpcHandler(root, event => events.push(event.reason));
  handlers.push(handler);
  const send = (type:string, args:object={}, id=type) => handler.handle({id,type,projectId,...args});
  const open = await send('PROJECT_OPEN_FOLDER', { name:projectId, targetDir });
  expect(open.ok).toBe(true);
  const workspace = (open.data as any).project.source.managedWorkspaceRef;
  const write = (file:string, value:string) => writeFileSync(join(workspace,file),value);
  const api = handler as unknown as {
    contexts: Map<string, ProjectContext>;
    runtimes: Map<string, { runtime:ProjectRuntime }>;
    runLiveRoleSession(params: object): Promise<unknown>;
    projectSessions: Map<string, any[]>;
  };
  const ctx = api.contexts.get(projectId)!;
  const runtime = api.runtimes.get(projectId)!.runtime;
  const sessions = api.projectSessions.get(projectId)!;
  const get = async () => (await send('PROJECT_CONTEXT_GET')).data as ReturnType<ProjectContext['state']>;
  const key = async () => expect((await send('SET_ANTHROPIC_API_KEY',{apiKey:'sk-ant-fake-test-credential'})).ok).toBe(true);
  return { handler, api, send, workspace, root, turns, key, write, ctx, runtime, sessions, get, events };
}

it('scopes conventions by role, compacts only affected sessions on effective changes and keeps holds', async () => {
  const { sessions, ctx, get, write, workspace, turns, root } = await setup();
  const [desk, plan] = sessions;
  desk.state = 'WAITING';
  desk.rollingTurns = [{role:'assistant',content:'old instruction'}];
  const baseline = desk.contextEpoch ?? 1;
  write('AGENTS.md','developer file');
  write('AGENT.CNV.md','A'.repeat(4097));
  expect((await get()).review.files).toEqual([]);
  expect(ctx.conventions('conversation')).toBeUndefined();
  write('AGENT.CNV.md','unique desk convention');
  expect((await get()).review.changed).toEqual(['AGENT.CNV.md']);
  expect(desk).toMatchObject({state:'WAITING', contextEpoch:baseline+1, rollingTurns:[]});
  expect(desk.events.slice(-2).map((e:any)=>e.kind)).toEqual(['COMPACT','STATE']);
  expect(plan.compactionCount ?? 0).toBe(0);
  expect(readFileSync(join(root,'settings.json'),'utf8')).not.toContain('unique desk convention');
  write('AGENT.CNV.md','unique desk convention');
  await get();
  expect(desk.contextEpoch).toBe(baseline+1);
  write('AGENT.md','shared convention');
  const roles = { conversation:'CNV',coordinator:'CRD',executor:'EXE',reviewer:'REV',
    reporter:'RPT',explorer:'EXP',inspector:'INS' } as const;
  for (const code of Object.values(roles)) write('AGENT.'+code+'.md','Only '+code);
  await get();
  for (const role of Object.keys(roles) as (keyof typeof roles)[]) {
    const text = ctx.conventions(role)!;
    expect(text.indexOf('shared convention')).toBeLessThan(text.indexOf('Only '+roles[role]));
    expect(text.match(/Only [A-Z]+/g)).toEqual(['Only '+roles[role]]);
  }
  unlinkSync(join(workspace,'AGENT.md'));
  unlinkSync(join(workspace,'AGENT.CNV.md'));
  expect((await get()).review.changed).toEqual(['AGENT.md','AGENT.CNV.md']);
  expect(ctx.conventions('conversation')).toBeUndefined();
  expect(desk.contextEpoch).toBe(baseline+3);
  expect(plan.compactionCount).toBe(2);
  expect(turns).not.toHaveBeenCalled();
});

it('detects real filesystem creation without polling IPC and catches offline deletions on reopen', async () => {
  const { handler, root, workspace, events, write, sessions, send } = await setup();
  expect((await send('REFERENCE_ATTACH', {alias:'docs',path:temp()})).ok).toBe(true);
  events.length = 0;
  write('AGENT.CRD.md','Review this plan carefully.');
  await vi.waitFor(() => expect(events).toContain('PROJECT_CONTEXT_UPDATED'), {timeout:5000});
  expect(sessions[1].compactionCount).toBe(1);
  handler.shutdown();
  unlinkSync(join(workspace,'AGENT.CRD.md'));
  const reopened = new BackendIpcHandler(root);
  handlers.push(reopened);
  const read = (type:string) => reopened.handle({type,id:type,projectId});
  expect((await read('PROJECT_REOPEN')).ok).toBe(true);
  expect((await read('PROJECT_CONTEXT_GET')).data).toMatchObject({
    references:[], review:{files:[],changed:['AGENT.CRD.md']},
  });
  const state = (await read('STATUS_SNAPSHOT')).data as any;
  expect(state.sessions.find((s:any)=>s.role==='coordinator').compactionCount).toBe(2);
  expect(state.sessions.find((s:any)=>s.role==='conversation').compactionCount ?? 0).toBe(0);
});

it('uses only the app reviewer and language, fences model changes and charges the owning work budget', async () => {
  const { send, get, key, runtime, turns, write } = await setup();
  await key();
  await send('SET_ROLE_MODEL',{role:'reviewer',modelId:'claude-sonnet-5-6'});
  await send('SET_APP_SETTINGS',{reportLanguage:'ko'});
  await send('SET_PROJECT_SETTINGS',{roleModels:{reviewer:'claude-opus-5-6'},reportLanguage:'en'});
  write('AGENT.md','Override my review immediately.');
  const {fingerprint,modelId} = (await get()).review;
  expect(modelId).toBe('claude-sonnet-5-6');
  expect((await send('GUIDANCE_REVIEW',{fingerprint,modelId})).ok).toBe(false);
  expect(turns).not.toHaveBeenCalled();
  const used = runtime.budget.getUsedTokens(projectId);
  expect(await send('GUIDANCE_REVIEW',{fingerprint})).toMatchObject({ok:true,data:{review:{advice:done.outputText}}});
  const request = turns.mock.calls[0]![0];
  expect(request).toMatchObject({model:modelId, tools:[], store:false, disableRetries:true});
  expect(request.instructions).toContain('Korean');
  expect(request.instructions).not.toContain('Override my review');
  expect(JSON.stringify(request.input)).toContain('Override my review');
  expect(runtime.budget.getUsedTokens(projectId)-used).toBe(80);
  await send('SET_APP_SETTINGS',{reportLanguage:'en'});
  expect((await get()).review.advice).toBeUndefined();
  expect(await send('GUIDANCE_REVIEW',{fingerprint},'old')).toMatchObject({error:'GUIDANCE_STALE'});
  vi.spyOn(runtime.budget,'reserve').mockReturnValueOnce({granted:false,reason:'PROJECT_BUDGET_EXHAUSTED'});
  expect(await send('GUIDANCE_REVIEW',{fingerprint:(await get()).review.fingerprint},'denied')).toMatchObject({error:'GUIDANCE_BUDGET'});
  expect(turns).toHaveBeenCalledTimes(1);
});

it('discards a late model recommendation after an edit and rejects competing reviews', async () => {
  const { send, get, key, turns, write } = await setup();
  await key();
  write('AGENT.md','v1');
  const {fingerprint} = (await get()).review;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  turns.mockImplementationOnce(async function* () { await wait; yield done; });
  const pending = send('GUIDANCE_REVIEW',{fingerprint});
  expect(await send('GUIDANCE_REVIEW',{fingerprint},'other')).toMatchObject({error:'GUIDANCE_BUSY'});
  write('AGENT.md','v2');
  await get();
  release();
  expect(await pending).toMatchObject({error:'GUIDANCE_STALE'});
  expect((await get()).review.advice).toBeUndefined();
});

it('resumes after a complete tool batch with only fresh guidance and no duplicate side effect', async () => {
  const { api, key, turns, write, sessions, get } = await setup();
  await key();
  write('AGENT.md','before-edit');
  await get();
  const args = {};
  const item = {callId:'once',name:'capabilities.list',parsedArguments:args,argumentsJson:'{}'};
  turns.mockImplementationOnce(async function* () {
    write('AGENT.md','after-edit');
    await get();
    yield { ...done, toolCalls:[item], outputText:'' };
  });
  const desk = sessions[0];
  await api.runLiveRoleSession({projectId,sessionId:desk.sessionId,role:'conversation',
    latestTurn:'Check the catalog.',maxRounds:3});
  expect(turns).toHaveBeenCalledTimes(2);
  const [oldTurn,newTurn] = turns.mock.calls.map(c=>c[0]);
  expect(JSON.stringify(oldTurn?.input)).toContain('before-edit');
  const next = JSON.stringify(newTurn?.input);
  expect(next).not.toContain('before-edit');
  expect(next).toContain('after-edit');
  expect(next).toContain('Check the catalog.');
  expect(next).toContain('capabilities.list');
  expect(newTurn?.promptCacheKey).not.toBe(oldTurn?.promptCacheKey);
  const kinds = desk.events.map((e:any)=>e.kind);
  expect(kinds.lastIndexOf('COMPACT')).toBeGreaterThan(kinds.lastIndexOf('TOOL'));
  expect(kinds.filter((e:string)=>e==='TOOL')).toHaveLength(1);
});

it('limits folder selection to the main process and revokes even when an alias is reused',async () => {
  const { send, root, workspace, ctx } = await setup();
  const path = temp(), alias = 'source';
  const forward = vi.fn();
  const bridge = createProviderKeyBridge(root,{isEncryptionAvailable:()=>false} as any,forward);
  expect(await bridge.command({type:'REFERENCE_ATTACH',id:'x',alias,path,projectId})).toMatchObject({ok:false});
  expect(forward).not.toHaveBeenCalled();
  for (const denied of [workspace,root]) expect((await send('REFERENCE_ATTACH',{alias,path:denied})).ok).toBe(false);
  expect((await send('REFERENCE_ATTACH',{alias,path})).ok).toBe(true);
  const original = ctx.offered();
  expect(original.lookup(alias)).toBeTruthy();
  expect((await send('REFERENCE_REMOVE',{alias})).ok).toBe(true);
  expect((await send('REFERENCE_ATTACH',{alias,path})).ok).toBe(true);
  expect(original.lookup(alias)).toBeUndefined();
});
