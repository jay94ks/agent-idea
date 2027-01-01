import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as models from '@agent-idea/model-openai';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('opens a new project with restored Grok role pins while only OpenAI is configured', async () => {
  const root = mkdtempSync(join(tmpdir(), 'missing-provider-'));
  const targetDir = mkdtempSync(join(tmpdir(), 'pinned-project-'));
  const projectId = 'pinned';
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('No network in tests'); }));
  vi.spyOn(models,'fetchOpenAIModelCatalog').mockResolvedValue({models:models.FALLBACK_MODELS,fromLiveApi:false});
  const openAI = vi.spyOn(models.OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* () {
    yield {type:'completed' as const,responseId:'unexpected',outputText:'unexpected',toolCalls:[]};
  });
  let backend = new BackendIpcHandler(root);
  try {
    for (const role of ['conversation', 'coordinator'] as const) {
      expect((await backend.handle({id:role,type:'SET_ROLE_MODEL',role,modelId:models.GROK_ROLE_MODELS[role]})).ok).toBe(true);
    }
    backend.shutdown();
    backend = new BackendIpcHandler(root);
    expect((await backend.handle({id:'key',type:'SET_OPENAI_API_KEY',apiKey:'sk-test-only'})).ok).toBe(true);
    const result = await backend.handle({id:'open',type:'PROJECT_OPEN_FOLDER',projectId,name:projectId,targetDir});
    expect(result.ok).toBe(true);
    for (const role of ['conversation', 'coordinator'] as const) {
      expect(result.data).toMatchObject({sessions:expect.arrayContaining([expect.objectContaining({
        role, modelId:models.GROK_ROLE_MODELS[role], modelSource:'explicit-override',
        modelRationale:expect.stringContaining('XAI_API_KEY_NOT_CONFIGURED'),
      })])});
    }
    expect(await backend.handle({id:'chat',type:'CHAT_SEND',projectId,text:'Hello'}))
      .toMatchObject({ok:false,error:'XAI_API_KEY_NOT_CONFIGURED'});
    expect(openAI).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    backend.shutdown();
    for (const dir of [root,targetDir]) rmSync(dir,{recursive:true,force:true});
  }
});

it('routes by role and session, keeps credentials separate and never switches a pinned role on key removal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mixed-providers-'));
  const project = mkdtempSync(join(tmpdir(), 'mixed-project-'));
  const id = 'mixed';
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('No network in tests'); }));
  vi.spyOn(models,'fetchOpenAIModelCatalog').mockResolvedValue({models:models.FALLBACK_MODELS,fromLiveApi:false,error:'HTTP_503'});
  vi.spyOn(models,'fetchAnthropicModelCatalog').mockResolvedValue({models:models.ANTHROPIC_FALLBACK_MODELS.map(m=>({...m,source:'anthropic-api'})),fromLiveApi:true,error:undefined});
  vi.spyOn(models,'fetchXaiModelCatalog').mockResolvedValue({models:models.XAI_FALLBACK_MODELS,fromLiveApi:true,error:undefined});
  for (const [kind,proto] of [['openai',models.OpenAIResponsesProvider.prototype],
      ['xai',models.XaiResponsesProvider.prototype],
      ['anthropic',models.AnthropicMessagesProvider.prototype]] as const) {
    vi.spyOn(proto, 'runTurn').mockImplementation(async function* (request) {
      calls.push(kind + '/' + request.model);
      yield {type:'completed' as const, responseId:'synthetic', outputText:'test', toolCalls:[]};
    });
  }
  const h=new BackendIpcHandler(root);
  const send=(type:string, data:Record<string,unknown>={})=>h.handle({id,type,...data});
  const projectId='mix';
  const open='sk-unit-dummy';
  const ant='sk-ant-unit-dummy';
  const grok='xai-unit-dummy';
  try {
    expect((await send('SET_OPENAI_API_KEY',{apiKey:grok})).ok).toBe(false);
    expect((await send('SET_XAI_API_KEY',{apiKey:open})).ok).toBe(false);
    expect((await send('SET_XAI_API_KEY',{apiKey:ant})).ok).toBe(false);
    expect((await send('SET_XAI_API_KEY',{apiKey:grok})).data).toMatchObject({
      providers:{openai:false,anthropic:false,xai:true},roleModels:{executor:'grok-4.7',conversation:'grok-4.3'},
    });
    expect((await send('TEST_XAI_CONNECTION')).data).toMatchObject({connected:true});
    expect((await send('SET_OPENAI_API_KEY',{apiKey:ant})).ok).toBe(false);
    expect((await send('SET_ANTHROPIC_API_KEY',{apiKey:open})).ok).toBe(false);
    const first=await send('SET_ANTHROPIC_API_KEY',{apiKey:ant});
    expect(first.data).toMatchObject({providers:{openai:false,anthropic:true},roleModels:{executor:'claude-sonnet-5-6'}});
    const both=await send('SET_OPENAI_API_KEY',{apiKey:open});
    expect(both.data).toMatchObject({providers:{openai:true,anthropic:true,xai:true},catalogError:'HTTP_503'});
    expect(JSON.stringify(both)).not.toContain(grok);
    expect(JSON.stringify(both)).not.toContain(open);
    const catalog=await send('GET_MODEL_CATALOG');
    expect(catalog.data).toMatchObject({fromLiveApi:true,error:'openai:HTTP_503'});
    expect((await send('PROJECT_OPEN_FOLDER',{projectId,name:projectId,targetDir:project})).ok).toBe(true);
    await send('SET_ROLE_MODEL',{role:'conversation',modelId:'claude-haiku-5-5'});
    const front=await send('CHAT_SEND',{projectId,text:'Hello'});
    expect(front.data).toMatchObject({providerUsed:'AnthropicMessagesProvider (claude-haiku-5-5)'});
    await send('SET_SESSION_MODEL',{projectId,sessionId:'conv-'+projectId,modelId:'gpt-6-luna'});
    expect((await send('CHAT_SEND',{projectId,text:'Good evening'})).ok).toBe(true);
    expect(calls).toEqual(['anthropic/claude-haiku-5-5','openai/gpt-6-luna']);
    await send('SET_SESSION_MODEL',{projectId,sessionId:'conv-'+projectId,modelId:'grok-4.3'});
    expect((await send('CHAT_SEND',{projectId,text:'Review my plan'})).data)
      .toMatchObject({providerUsed:'XaiResponsesProvider (grok-4.3)'});
    expect(calls.at(-1)).toBe('xai/grok-4.3');
    expect((await send('CLEAR_XAI_API_KEY')).data).toMatchObject({providers:{openai:true,anthropic:true,xai:false}});
    expect(await send('CHAT_SEND',{projectId,text:'Check my changes'})).toMatchObject({ok:false,error:'XAI_API_KEY_NOT_CONFIGURED'});
    await send('SET_SESSION_MODEL',{projectId,sessionId:'conv-'+projectId,modelId:'gpt-6-luna'});
    expect((await send('CLEAR_OPENAI_API_KEY')).data).toMatchObject({configured:true,providers:{openai:false,anthropic:true}});
    expect(await send('CHAT_SEND',{projectId,text:'One more'})).toMatchObject({ok:false,error:'OPENAI_API_KEY_NOT_CONFIGURED'});
    expect(calls).toHaveLength(3);
    const settings=readFileSync(join(root,'settings.json'),'utf8');
    expect(settings).not.toContain(open);
    expect(settings).not.toContain(ant);
    expect(settings).not.toContain(grok);
    expect((await send('CLEAR_ANTHROPIC_API_KEY')).data).toMatchObject({configured:false});
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    h.shutdown();
    for (const dir of [root,project]) rmSync(dir,{recursive:true,force:true});
  }
});
