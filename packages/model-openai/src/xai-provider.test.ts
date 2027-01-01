import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AnthropicMessagesProvider, FALLBACK_MODELS, GROK_ROLE_MODELS, OpenAIResponsesProvider, XAI_FALLBACK_MODELS,
  XaiResponsesProvider, composeRolePrompt, fetchAnthropicModelCatalog, fetchOpenAIModelCatalog,
  fetchXaiModelCatalog, formatModelCatalogForCoordinator, getDefaultModelForRole, getModelContextLimits,
  modelProviderId, providerForModel, selectModelFromCatalog, type ModelEvent, type ModelProvider, type ModelTurnRequest,
} from './index.js';

const model = 'grok-4.7';
const key = 'xai-fixture-only';
const request:ModelTurnRequest = {model,instructions:'Project policy',input:[{role:'user',content:'Help.'}]};
const stream = (...items:object[]) => new Response(items.map(i=>'data: '+JSON.stringify(i)+'\n\n').join(''),
  {headers:{'Content-Type':'text/event-stream'}});
async function collect(provider:ModelProvider, req:ModelTurnRequest, signal=new AbortController().signal) {
  const events:ModelEvent[] = [];
  for await (const ev of provider.runTurn(req,signal)) events.push(ev);
  return events;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('Grok provider isolation and role selection', () => {
  it('routes only to the selected provider, even if all three keys exist', async () => {
    const fetch = vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('No network'));
    const keys = {openAiApiKey:'sk-test',anthropicApiKey:'sk-ant-test',xaiApiKey:key};
    expect(modelProviderId(' Grok-4.3')).toBe('xai');
    expect(providerForModel(model,keys)).toBeInstanceOf(XaiResponsesProvider);
    expect(providerForModel('claude-sonnet-5',keys)).toBeInstanceOf(AnthropicMessagesProvider);
    expect(providerForModel('gpt-6-luna',keys)).toBeInstanceOf(OpenAIResponsesProvider);
    for (const xaiApiKey of [null,'sk-other','sk-ant-bad','xai-','xai-a b']) {
      expect(() => providerForModel(model,{...keys,xaiApiKey})).toThrow('XAI_API_KEY_NOT_CONFIGURED');
    }
    expect(()=>providerForModel('gpt-6-luna',{openAiApiKey:key})).toThrow('OPENAI_API_KEY_NOT_CONFIGURED');
    expect(()=>providerForModel('claude-opus-5',{anthropicApiKey:key})).toThrow('ANTHROPIC_API_KEY_NOT_CONFIGURED');
    expect((await fetchOpenAIModelCatalog(key)).fromLiveApi).toBe(false);
    expect((await fetchAnthropicModelCatalog(key)).fromLiveApi).toBe(false);
    expect((await fetchXaiModelCatalog('sk-other')).fromLiveApi).toBe(false);
    expect((await collect(new OpenAIResponsesProvider({apiKey:'sk-test'}),request)).at(-1)).toMatchObject({type:'error'});
    for (const id of ['grok-imagine-image','grok-voice','grok-5-beta','grok-4.7-multi-agent','gpt-6-luna']) {
      expect((await collect(new XaiResponsesProvider({apiKey:key}),{...request,model:id})).at(-1)).toMatchObject({type:'error'});
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses only chat models, account context limits and standard offline defaults', async () => {
    const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({data:[
      {id:model,context_length:333000,max_output_tokens:9000,input_modalities:['text']},
      {id:model,context_length:333000,max_output_tokens:9000,input_modalities:['text']},
      {id:'grok-4.3'}, {id:'grok-5-beta'}, {id:'grok-4.7-multi-agent'}, {id:'grok-imagine-video'},
      {id:'grok-voice'}, {id:'grok-4.6',output_modalities:['audio']}, {id:'claude-sonnet-5'}, {id:'gpt-6.2'},
    ]}));
    const offline=await fetchXaiModelCatalog(null);
    expect(offline.models).toEqual(XAI_FALLBACK_MODELS);
    expect(offline.models.some(m=>m.id.includes('beta'))).toBe(false);
    expect(getModelContextLimits('grok-4.3')).toEqual({contextWindowTokens:1_000_000,maxOutputTokens:128_000});
    expect(getModelContextLimits(model).contextWindowTokens).toBe(500_000);
    for (const role of ['conversation','coordinator','executor','reviewer','reporter'] as const) {
      expect(getDefaultModelForRole(role,offline.models).modelId).toBe(GROK_ROLE_MODELS[role]);
    }
    const live = await fetchXaiModelCatalog(key);
    expect(fetch).toHaveBeenCalledWith('https://api.grok.com/v1/models',expect.objectContaining({method:'GET'}));
    expect(live.fromLiveApi).toBe(true);
    expect(live.models.map(m=>m.id)).toEqual([model,'grok-4.3']);
    expect(live.models[0]).toMatchObject({provider:'xai',source:'xai-api',contextWindowTokens:333000,
      maxOutputTokens:9000,modalities:['text']});
    const pool=[...FALLBACK_MODELS,...live.models];
    expect(selectModelFromCatalog(pool,{role:'executor',explicitOverride:model}).modelId).toBe(model);
    expect(formatModelCatalogForCoordinator(pool).map(m=>m.id)).toContain(model);
    expect(()=>selectModelFromCatalog(pool,{role:'executor',explicitOverride:'grok-5-beta'})).toThrow('XAI_MODEL_NOT_AVAILABLE');
  });

  it('pins the endpoint, suppresses ambient headers and preserves complete tool output only within the active turn', async () => {
    vi.stubEnv('OPENAI_BASE_URL','https://invalid.example');
    vi.stubEnv('OPENAI_ORG_ID','secret-org');
    vi.stubEnv('OPENAI_PROJECT_ID','secret-project');
    vi.stubEnv('OPENAI_API_KEY','sk-ambient');
    const bodies:any[]=[];
    const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async (_url,init)=>{
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      const output = bodies.length === 1 ? [
        {type:'reasoning',encrypted_content:'opaque-value',summary:[]},
        ...body.tools.map((tool:any,i:number)=>({type:'function_call',call_id:'id-'+i,name:tool.name,arguments:'{"k":1}'})),
      ] : [{type:'message',role:'assistant',content:[{type:'output_text',text:'완료'}]}];
      return stream({type:'response.output_item.done',item:output.at(-1)},
        {type:'response.completed',response:{id:'r1',status:'completed',output,
          usage:{input_tokens:23,output_tokens:6,input_tokens_details:{cached_tokens:5}}}});
    });
    const provider = new XaiResponsesProvider({apiKey:key});
    const req:ModelTurnRequest = {...request,store:true,input:[...request.input],
      tools:['a.b','a_b','not.offered'].map(name=>({type:'function',name,description:'test',parameters:{type:'object'}})),
      allowedTools:['a.b','a_b']};
    const events=await collect(provider,req);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options]=fetch.mock.calls[0]!;
    expect(url).toBe('https://api.grok.com/v1/responses');
    expect(options?.headers).toEqual({'Content-Type':'application/json',Authorization:'Bearer '+key});
    expect(options?.redirect).toBe('error');
    expect(bodies[0]).toMatchObject({model,stream:true,store:false});
    expect(bodies[0].input[0]).toMatchObject({role:'system',content:expect.stringContaining('respectful')});
    expect(bodies[0].input[0].content).toContain('evidence');
    expect(JSON.stringify(bodies[0])).not.toContain('not.offered');
    expect(JSON.stringify(events)).not.toContain('opaque-value');
    expect(events).toContainEqual({type:'usage',inputTokens:23,outputTokens:6,cachedTokens:5});
    const done=events.find(e=>e.type==='completed');
    expect(done?.toolCalls.map(c=>c.name)).toEqual(['a.b','a_b']);
    for (const call of done!.toolCalls) req.input.push(
      {type:'function_call',name:call.name,call_id:call.callId,arguments:call.argumentsJson},
      {type:'function_call_output',call_id:call.callId,output:'ok'});
    expect((await collect(provider,req)).at(-1)).toMatchObject({type:'completed',outputText:'완료'});
    expect(bodies[1].input.slice(2).map((item:any)=>item.type)).toEqual(
      ['reasoning','function_call','function_call','function_call_output','function_call_output']);
    expect(bodies[1].input[2].encrypted_content).toBe('opaque-value');
    expect(bodies[1].previous_response_id).toBeUndefined();
  });

  it('fails closed on interruption, malformed calls, revoked tools and HTTP errors without retry or key disclosure', async () => {
    const item = {type:'function_call',call_id:'id',name:'ungranted',arguments:'{}'};
    const api=vi.spyOn(globalThis,'fetch')
      .mockResolvedValueOnce(stream({type:'response.output_item.done',item}))
      .mockResolvedValueOnce(stream({type:'response.completed',response:{id:'r',output:[item]}}))
      .mockResolvedValueOnce(stream({type:'response.completed',response:{id:'r',output:[{...item,arguments:'{'}]}}))
      .mockResolvedValueOnce(stream({type:'response.incomplete',response:{id:'r',output:[item]}}))
      .mockResolvedValueOnce(new Response(key,{status:429}))
      .mockResolvedValueOnce(new Response(key,{status:401}));
    const provider=new XaiResponsesProvider({apiKey:key});
    for (let i=0;i<5;i++) {
      const events=await collect(provider,i===2 ? {...request,tools:[
        {type:'function',name:'ungranted',description:'test',parameters:{type:'object'}}]}:request);
      expect(events.some(e=>e.type==='completed'||e.type==='tool_call_ready')).toBe(false);
      expect(events.at(-1)?.type).toBe(i===3?'incomplete':'error');
      expect(JSON.stringify(events)).not.toContain(key);
      if (i===4) expect(events.at(-1)).toMatchObject({code:'XAI_HTTP_429'});
    }
    const result=await fetchXaiModelCatalog(key);
    expect(result.error).toBe('HTTP_401');
    expect(JSON.stringify(result)).not.toContain(key);
    const aborted=new AbortController(); aborted.abort();
    expect((await collect(provider,request,aborted.signal)).at(-1)).toMatchObject({code:'ABORTED'});
    expect(api).toHaveBeenCalledTimes(6);
  });

  it('requires explicit image egress and restricts enabled xAI media tools to executor', () => {
    const availableBuiltinFeatures=['xai_image_generation','xai_video_generation','xai_voice_generation'].map(featureKey=>({
      id:featureKey,featureKey,name:featureKey,description:'media',effects:'external',recommendedRoles:['executor'],
      inputSchema:{type:'object'},
    }));
    const input={contextEpoch:1,ownershipEpoch:1,generationVector:{},latestTurn:'Inspect',
      attachmentProvider:'xai' as const,availableBuiltinFeatures};
    const attachment={id:'pic',filename:'local.png',mimeType:'image/png',dataUrl:'data:image/png;base64,AA==',
      policyAllowedForOpenAI:true,policyAllowedForAnthropic:true};
    const conv=composeRolePrompt({...input,role:'conversation',attachments:[attachment]});
    expect(JSON.stringify(conv.suffixMessages)).not.toContain('base64');
    expect(JSON.stringify(conv)).not.toContain('xai_image_generation');
    const exec=composeRolePrompt({...input,role:'executor',attachments:[
      {...attachment,policyAllowedForXai:true},
      {...attachment,id:'mesh',filename:'mesh.glb',mimeType:'model/gltf-binary',dataUrl:'local-model-bytes',policyAllowedForXai:true},
    ]});
    expect(JSON.stringify(exec.suffixMessages)).toContain('base64');
    expect(JSON.stringify(exec.suffixMessages)).not.toContain('local-model-bytes');
    expect(exec.tools.filter(t=>t.name.startsWith('builtin.xai_'))).toHaveLength(3);
  });
});
