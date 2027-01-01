import type OpenAI from 'openai';
import { apiToolName, type ModelEvent, type ModelProvider, type ModelTurnRequest, type ToolCallItem } from './provider.js';
import { isGrokChat } from './xai-catalog.js';
import { xaiClient, xaiHttpStatus } from './xai-client.js';

const professional = 'Use respectful, professional language in the user’s language. ' +
  'Give constructive criticism supported by specific evidence, explain the impact and propose a remedy. ' +
  'Avoid sarcasm, ridicule, insults and profanity. Model choice never grants additional authority.';

type Output = {
  type: string;
  name?: string;
  arguments?: string;
  call_id?: string;
  content?: Array<{type:string; text?:string}>;
};
type Result = {
  id?: string;
  status?: string;
  output?: Output[];
  usage?: {input_tokens?:number; output_tokens?:number; input_tokens_details?:{cached_tokens?:number}};
};

// The runtime records alternating call/result pairs. Grok needs the complete previous
// output in order, followed by all function results. Keep opaque items in this provider only.
function history(request: ModelTurnRequest, prior: Map<string,Output[]>) {
  const input: unknown[] = [{role:'system',content:request.instructions + '\n\n' + professional}];
  const calls: Output[] = [];
  const results: unknown[] = [];
  const flush = () => {
    if (!calls.length && !results.length) return;
    if (calls.length !== results.length) throw new Error('UNPAIRED_RESULT');
    const previous = prior.get(calls[0]!.call_id!);
    if (previous) {
      const sent = previous.filter(item => item.type === 'function_call');
      if (sent.length !== calls.length || sent.some((c,i) => c.call_id !== calls[i]?.call_id ||
        c.name !== calls[i]?.name || c.arguments !== calls[i]?.arguments)) throw new Error('MISMATCHED_CALL');
    }
    input.push(...(previous ?? calls), ...results);
    calls.length = results.length = 0;
  };
  for (const item of request.input) {
    if ('role' in item) {
      flush();
      if (Array.isArray(item.content) && item.content.some(part => part.type === 'input_file' ||
        part.type === 'input_image' && !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(part.image_url))) {
        throw new Error('UNSUPPORTED_ATTACHMENT');
      }
      input.push({role:item.role === 'developer' ? 'system' : item.role,content:item.content});
    } else if (item.type === 'function_call') {
      if (prior.has(item.call_id)) flush();
      calls.push({...item,name:apiToolName(item.name)});
    } else {
      if (!item.call_id || item.call_id !== calls[results.length]?.call_id) throw new Error('UNPAIRED_RESULT');
      results.push(item);
    }
  }
  flush();
  return input as OpenAI.Responses.ResponseInput;
}

export class XaiResponsesProvider implements ModelProvider {
  readonly kind = 'xai' as const;
  private readonly client: OpenAI;
  private readonly idleTimeoutMs: number;
  private readonly continuations = new Map<string,Output[]>();

  constructor(options: {apiKey:string; idleTimeoutMs?:number}) {
    this.client = xaiClient(options.apiKey, 180_000);
    this.idleTimeoutMs = options.idleTimeoutMs ?? 180_000;
  }

  async *runTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const idle = new AbortController();
    const timer = setTimeout(() => idle.abort(), this.idleTimeoutMs);
    timer.unref();
    try {
      if (!isGrokChat(request.model) || signal.aborted) throw new Error('UNAVAILABLE_MODEL');
      const names = new Map<string,string>();
      const tools = (request.tools ?? []).filter(t => !request.toolChoiceNone &&
        (!request.allowedTools || request.allowedTools.includes(t.name))).map(t => {
        const name = apiToolName(t.name);
        if (names.has(name)) throw new Error('DUPLICATE_TOOL');
        names.set(name,t.name);
        return { type:'function' as const, name, description:t.description, parameters:t.parameters, strict:t.strict ?? false };
      });
      const stream = await this.client.responses.create({
        model:request.model, input:history(request,this.continuations), store:false, stream:true,
        max_output_tokens:request.maxOutputTokens,
        ...(request.reasoningEffort ? { reasoning:{effort:request.reasoningEffort} } : {}),
        ...(request.promptCacheKey ? {prompt_cache_key:request.promptCacheKey} : {}),
        ...(tools.length ? {tools} : {}),
      }, {signal:AbortSignal.any([signal,idle.signal])});
      let outputText = '';
      let response: Result | undefined;
      const items: Output[] = [];
      let activityAt = -Infinity;
      for await (const event of stream as AsyncIterable<Record<string,unknown>>) {
        timer.refresh();
        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
          outputText += event.delta;
          yield {type:'text_delta',delta:event.delta};
        } else if (event.type === 'response.function_call_arguments.delta' &&
          typeof event.delta === 'string' && event.delta.length && performance.now() - activityAt >= 10_000) {
          activityAt = performance.now();
          yield {type:'tool_argument_activity'};
        } else if (event.type === 'response.output_item.done') {
          items.push(event.item as Output);
        } else if (event.type === 'response.incomplete') {
          yield {type:'incomplete',reason:'INCOMPLETE'};
          return;
        } else if (event.type === 'response.refusal.done') {
          yield {type:'refusal',reason:'Grok declined the request'};
          return;
        } else if (event.type === 'response.failed' || event.type === 'error') {
          throw new Error('XAI_RESPONSE_FAILED');
        } else if (event.type === 'response.completed') {
          response = event.response as Result;
          break;
        }
      }
      if (signal.aborted || idle.signal.aborted) throw new Error('ABORTED');
      if (!response?.id) {
        yield {type:'error',code:'STREAM_INTERRUPTED',message:'Grok stream ended before completion',retryable:true};
        return;
      }
      const usage = response.usage;
      if (usage) yield {type:'usage',inputTokens:usage.input_tokens ?? 0,outputTokens:usage.output_tokens ?? 0,
        cachedTokens:usage.input_tokens_details?.cached_tokens ?? 0};
      if (response.status && response.status !== 'completed') {
        yield {type:'incomplete',reason:'INCOMPLETE'};
        return;
      }

      // Function calls may arrive as a single complete item. Never dispatch a partial
      // call or duplicate one already present on the terminal response.
      const output = response.output ?? items;
      const toolCalls: ToolCallItem[] = [];
      let finalText = '';
      for (const item of output) {
        if (item.type === 'message') {
          for (const part of item.content ?? []) {
            if (part.type === 'refusal') {
              yield {type:'refusal',reason:'Grok declined the request'};
              return;
            }
            if (part.type === 'output_text') finalText += part.text ?? '';
          }
        } else if (item.type === 'function_call') {
          const name = names.get(item.name ?? '');
          if (!name || !item.call_id || typeof item.arguments !== 'string' ||
              this.continuations.has(item.call_id) || toolCalls.some(c => c.callId === item.call_id)) throw new Error('UNEXPECTED_TOOL');
          const parsedArguments: unknown = JSON.parse(item.arguments);
          if (!parsedArguments || typeof parsedArguments !== 'object' || Array.isArray(parsedArguments)) throw new Error('INVALID_TOOL_INPUT');
          toolCalls.push({name,callId:item.call_id,argumentsJson:item.arguments,parsedArguments});
        }
      }
      if (toolCalls.length) this.continuations.set(toolCalls[0]!.callId, output);
      else this.continuations.clear();
      outputText = finalText || outputText;
      if (outputText) yield {type:'text_done',text:outputText};
      for (const call of toolCalls) yield {type:'tool_call_ready',call};
      yield {type:'completed',responseId:response.id,outputText,toolCalls};
    } catch (err) {
      const status = xaiHttpStatus(err);
      const code = signal.aborted ? 'ABORTED' : idle.signal.aborted ? 'STREAM_IDLE_TIMEOUT' :
        status ? 'XAI_HTTP_' + status : 'XAI_REQUEST_FAILED';
      yield {type:'error',code,message:'Grok Responses request failed',
        retryable:!signal.aborted && (idle.signal.aborted || status === 429 || (status ?? 0) >= 500)};
    } finally {
      clearTimeout(timer);
    }
  }
}
