import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AnthropicMessagesProvider, ANTHROPIC_FALLBACK_MODELS, fetchAnthropicModelCatalog,
  formatModelCatalogForCoordinator, FALLBACK_MODELS, providerForModel, selectModelFromCatalog,
  type ModelEvent, type ModelTurnRequest,
} from './index.js';

const close: (() => void)[] = [];
afterEach(() => { for (const end of close.splice(0)) end(); });
async function local(handler: (res: ServerResponse, path: string, body: any) => void) {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    if (req.headers.authorization !== 'Bearer test-only' || !req.headers['anthropic-version'] || req.headers['x-api-key']) {
      res.writeHead(401).end();
      return;
    }
    handler(res, req.url!, body ? JSON.parse(body) : {});
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  close.push(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

const model = 'claude-sonnet-5-6';
const request: ModelTurnRequest = { model, instructions: 'test', input: [{ role: 'user', content: 'test' }] };
async function collect(p: AnthropicMessagesProvider, req: ModelTurnRequest) {
  const events: ModelEvent[] = [];
  for await (const event of p.runTurn(req, new AbortController().signal)) events.push(event);
  return events;
}

function respond(res: ServerResponse, names: string[], stop = names.length ? 'tool_use' : 'end_turn') {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const emit = (type: string, data: object) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n');
  emit('message_start', { message: { id:'msg1', type:'message', role:'assistant', model, content:[],
    stop_reason:null, stop_sequence:null, usage:{input_tokens:8,output_tokens:1,cache_creation_input_tokens:3,cache_read_input_tokens:9} } });
  emit('content_block_start', { index:0, content_block:{type:'text',text:''} });
  emit('content_block_delta', { index:0, delta:{type:'text_delta',text:'응답'} });
  emit('content_block_stop', { index:0 });
  for (const [i,name] of names.entries()) {
    const index=i+1;
    emit('content_block_start', { index, content_block:{ type:'tool_use', id:'tu'+i, name, input:{} } });
    for (const partial_json of ['{"k":', '42}']) emit('content_block_delta', { index, delta:{ type:'input_json_delta', partial_json } });
    emit('content_block_stop', { index });
  }
  emit('message_delta', { delta:{stop_reason:stop,stop_sequence:null}, usage:{output_tokens:6} });
  emit('message_stop', {});
  res.end();
}

describe('Claude Messages and provider isolation', () => {
  it.each(['report.submit', 'review.submit_verdict'] as const)('reserves only %s without breaking the signed tool list', async required => {
    const bodies: any[] = [];
    const baseURL = await local((res, _path, body) => {
      bodies.push(body);
      respond(res, [body.tools[bodies.length === 1 ? 0 : 1].name]);
    });
    const provider = new AnthropicMessagesProvider({ apiKey: 'test-only', baseURL });
    const req: ModelTurnRequest = { ...request, tools: ['documents.read', required].map(name => ({
      type: 'function', name, description: name, parameters: { type: 'object' },
    })) };
    const initial = (await collect(provider, req)).find(e => e.type === 'completed');
    const call = initial!.toolCalls[0]!;
    const result = await collect(provider, { ...req, anthropicSubmission: required, input: [...req.input,
      { type: 'function_call', name: call.name, call_id: call.callId, arguments: call.argumentsJson },
      { type: 'function_call_output', call_id: call.callId, output: 'ok' },
    ] });
    expect(bodies[1].tools).toEqual(bodies[0].tools);
    expect(bodies[1].tool_choice).toEqual({ type: 'tool', name: bodies[0].tools[1].name, disable_parallel_tool_use: true });
    expect(result.at(-1)).toMatchObject({ type: 'completed', toolCalls: [{ name: required }] });
    const bad = await collect(provider, { ...req, anthropicSubmission: required, allowedTools: ['documents.read'] });
    expect(bad.at(-1)?.type).toBe('error');
    expect(bodies).toHaveLength(2);
  });

  it('discovers active pages and honors capability flags, limits and the account scope', async () => {
    const baseURL = await local((res, path) => {
      const next = path.includes('after_id=');
      const id = next ? 'claude-opus-5-6' : model;
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({data:[{ id, type:'model', lifecycle:'active', max_input_tokens:444000,max_tokens:9000,
        capabilities:{image_input:{supported:true},pdf_input:{supported:false}} },
        {id:'claude-old', lifecycle:'retired'},{id:'gpt-fake'}], has_more:!next, last_id:id,first_id:id}));
    });
    const result = await fetchAnthropicModelCatalog('test-only',baseURL);
    expect(result.fromLiveApi).toBe(true);
    expect(result.models.map(m=>m.id)).toEqual([model,'claude-opus-5-6']);
    expect(result.models[0]).toMatchObject({source:'anthropic-api',provider:'anthropic',
      contextWindowTokens:444000,maxOutputTokens:9000,modalities:['text','image']});
    expect(selectModelFromCatalog(result.models,{role:'reviewer'}).modelId).toBe('claude-opus-5-6');
    const pool = [...FALLBACK_MODELS,...ANTHROPIC_FALLBACK_MODELS];
    expect(formatModelCatalogForCoordinator(pool).map(m=>m.id)).toContain(model);
    expect(selectModelFromCatalog(pool,{role:'executor',explicitOverride:model}).modelId).toBe(model);
    expect(selectModelFromCatalog(ANTHROPIC_FALLBACK_MODELS,{role:'conversation'}).modelId).toBe('claude-haiku-5-5');
  });

  it('round-trips multiple tool results as one user message and accounts for cached input', async () => {
    const bodies:any[]=[];
    const baseURL=await local((res,path,body)=>{
      bodies.push(body);
      respond(res,bodies.length===1 ? body.tools.map((t:any)=>t.name) : []);
    });
    const p = new AnthropicMessagesProvider({apiKey:'test-only',baseURL});
    const req:ModelTurnRequest={...request,input:[{role:'user',content:[
      {type:'input_text',text:'see'},{type:'input_image',image_url:'data:image/png;base64,AA=='},
      {type:'input_file',filename:'a.pdf',file_data:'data:application/pdf;base64,AA=='}
    ]}],tools:['status.read','status_read','not.offered'].map(name=>({type:'function',name,description:'read',parameters:{type:'object'}})),
      allowedTools:['status.read','status_read']};
    const events=await collect(p,req);
    const done=events.find(e=>e.type==='completed');
    expect(done?.toolCalls.map(c=>c.name)).toEqual(['status.read','status_read']);
    expect(events.filter(e=>e.type==='tool_argument_activity')).toHaveLength(1);
    expect(events).toContainEqual({type:'usage',inputTokens:20,cachedTokens:9,outputTokens:6});
    for(const c of done!.toolCalls)req.input.push({type:'function_call',name:c.name,call_id:c.callId,arguments:c.argumentsJson},
      {type:'function_call_output',call_id:c.callId,output:'ok'});
    expect((await collect(p,req)).at(-1)).toMatchObject({type:'completed',outputText:'응답'});
    expect(bodies[0].messages[0].content.map((b:any)=>b.type)).toEqual(['text','image','document']);
    expect(bodies[1].messages.map((m:any)=>m.role)).toEqual(['user','assistant','user']);
    expect(bodies[1].messages[1].content.map((b:any)=>b.type)).toEqual(['text','tool_use','tool_use']);
    expect(bodies[1].messages[2].content.map((b:any)=>b.tool_use_id)).toEqual(['tu0','tu1']);
  });

  it.each([
    ['messages.1: unexpected tool_use_id in tool_result', ' (tool result ordering)'],
    ['invalid signature in thinking block', ' (continuation signature)'],
    ['unknown reason', ''],
  ])('exposes only an allowlisted hint for a rejected request (%s)', async (reason, hint) => {
    const baseURL = await local(res => res.writeHead(400, { 'content-type': 'application/json' }).end(
      JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: reason + ' PRIVATE' } }),
    ));
    const events = await collect(new AnthropicMessagesProvider({ apiKey: 'test-only', baseURL }), request);
    expect(events).toEqual([{ type: 'error', code: 'ANTHROPIC_HTTP_400', retryable: false,
      message: 'Claude Messages request failed' + hint }]);
  });

  it.each([false, true])('preserves the bound prefix and schemas while disabling calls on final summaries (forged tool: %s)', async forged => {
    const bodies: any[] = [];
    const baseURL = await local((res, _path, body) => {
      bodies.push(body);
      if (bodies.length === 1) return respond(res, [body.tools[0].name]);
      const previous = bodies[0];
      if (JSON.stringify(body.tools) !== JSON.stringify(previous.tools) ||
          JSON.stringify(body.messages.slice(0, previous.messages.length)) !== JSON.stringify(previous.messages) ||
          body.tool_choice?.type !== 'none') {
        res.writeHead(400).end('prefix mismatch');
        return;
      }
      respond(res, forged ? [body.tools[0].name] : []);
    });
    const provider = new AnthropicMessagesProvider({ apiKey: 'test-only', baseURL });
    const req: ModelTurnRequest = {
      ...request, input: [...request.input, { role: 'user', content: 'EXECUTOR_PROGRESS: 1' }],
      tools: ['workspace.read', 'workspace.write'].map(name => ({
        type: 'function', name, description: name, parameters: { type: 'object' },
      })), allowedTools: ['workspace.read'],
    };
    const initial = (await collect(provider, req)).find(e => e.type === 'completed');
    const call = initial!.toolCalls[0]!;
    const summary = await collect(provider, { ...req, toolChoiceNone: true, input: [...req.input,
      { type: 'function_call', name: call.name, call_id: call.callId, arguments: call.argumentsJson },
      { type: 'function_call_output', call_id: call.callId, output: 'x'.repeat(3350) },
      { role: 'user', content: 'EXECUTOR_PROGRESS: 0' },
      { role: 'developer', content: 'Summarize.' },
    ] });
    expect(bodies).toHaveLength(2);
    expect(bodies[1].tools).toHaveLength(1);
    expect(bodies[1].tools).toEqual(bodies[0].tools);
    expect(bodies[1].tool_choice).toEqual({ type: 'none' });
    const i = bodies[0].messages.length;
    expect(bodies[1].messages[i].content.at(-1)).toMatchObject({ type: 'tool_use', id: call.callId });
    expect(bodies[1].messages[i + 1].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: call.callId });
    expect(summary.some(e => e.type === 'tool_call_ready')).toBe(false);
    expect(summary.at(-1)).toMatchObject(forged ? { type: 'error', code: 'ANTHROPIC_REQUEST_FAILED' }
      : { type: 'completed', toolCalls: [] });
  });

  it('does not dispatch truncated calls, disclose remote errors or swap keys', async () => {
    const baseURL=await local(res=>respond(res,['anything'],'max_tokens'));
    expect((await collect(new AnthropicMessagesProvider({apiKey:'test-only',baseURL}),request)).at(-1))
      .toEqual({ type:'incomplete',reason:'max_tokens' });
    const failing=await local(res=>res.writeHead(401).end('private upstream body'));
    const result=await collect(new AnthropicMessagesProvider({apiKey:'test-only',baseURL:failing}),request);
    expect(result.at(-1)).toMatchObject({type:'error',code:'ANTHROPIC_HTTP_401'});
    expect(JSON.stringify(result)).not.toContain('private upstream body');
    expect(()=>providerForModel(model,{openAiApiKey:'local'})).toThrow('ANTHROPIC_API_KEY_NOT_CONFIGURED');
    expect(()=>providerForModel('gpt-6-luna',{anthropicApiKey:'local'})).toThrow('OPENAI_API_KEY_NOT_CONFIGURED');
  });
});
