import OpenAI from 'openai';
import { modelProviderId } from './provider.js';
import type { ModelEvent, ModelProvider, ModelTurnRequest, ToolCallItem } from './provider.js';

const TOOL_ACTIVITY_INTERVAL_MS = 10_000;

export interface OpenAIProviderOptions {
  apiKey: string;
  baseURL?: string;
  idleTimeoutMs?: number;
}

export class OpenAIResponsesProvider implements ModelProvider {
  public readonly kind = 'openai' as const;
  private readonly client: OpenAI;
  private readonly idleTimeoutMs: number;

  constructor(options: OpenAIProviderOptions) {
    if (/^(?:xai-|sk-ant-)/i.test(options.apiKey.trim())) throw new Error('OPENAI_API_KEY_NOT_CONFIGURED');
    this.idleTimeoutMs = options.idleTimeoutMs ?? 180_000;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseURL,
    });
  }

  async *runTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    if (modelProviderId(request.model) !== 'openai') {
      yield { type:'error', code:'INVALID_OPENAI_MODEL', message:'Model requires a different provider', retryable:false };
      return;
    }
    const idle = new AbortController();
    const timer = setTimeout(() => idle.abort(), this.idleTimeoutMs);
    timer.unref();
    try {
      const decodeToolName = new Map<string, string>();
      const encodeName = (name: string): string => {
        const encoded = name.replace(/[^a-zA-Z0-9_-]/g, '_');
        decodeToolName.set(encoded, name);
        return encoded;
      };

      const sanitizedTools = request.tools?.map((t) => ({
        type: 'function' as const,
        name: encodeName(t.name),
        description: t.description,
        parameters: t.parameters,
        strict: t.strict ?? false,
      }));

      const sanitizedInput = request.input.map((item) => {
        if ('type' in item && item.type === 'function_call') {
          return { ...item, name: encodeName(item.name) };
        }
        return item;
      });

      const toolChoice = request.toolChoiceNone
        ? ('none' as const)
        : request.allowedTools && request.allowedTools.length > 0
          ? {
              type: 'allowed_tools' as const,
              mode: 'auto' as const,
              tools: request.allowedTools.map((name) => ({ type: 'function' as const, name: encodeName(name) })),
            }
          : undefined;

      const stream = await this.client.responses.create(
        {
          model: request.model,
          instructions: request.instructions,
          input: sanitizedInput as OpenAI.Responses.ResponseInput,
          tools: sanitizedTools,
          tool_choice: toolChoice as OpenAI.Responses.ResponseCreateParams['tool_choice'],
          max_output_tokens: request.maxOutputTokens,
          store: request.store ?? false,
          ...(request.promptCacheKey ? { prompt_cache_key: request.promptCacheKey } : {}),
          reasoning: request.reasoningEffort ? { effort: request.reasoningEffort } : undefined,
          metadata: request.metadata,
          stream: true,
        },
        { signal: AbortSignal.any([signal, idle.signal]), ...(request.disableRetries ? { maxRetries: 0 } : {}) },
      );

      let outputText = '';
      const completedToolCalls: ToolCallItem[] = [];
      const pendingCalls = new Map<string, { callId: string; name: string }>();
      let responseId = '';
      let completed = false;
      let nextToolActivityAt: number | undefined;

      for await (const ev of stream as AsyncIterable<Record<string, unknown>>) {
        timer.refresh();
        const type = ev.type as string | undefined;

        if (type === 'response.created') {
          const resp = ev.response as { id?: string } | undefined;
          if (resp?.id) responseId = resp.id;
        } else if (type === 'response.output_text.delta') {
          const delta = (ev.delta as string) ?? '';
          outputText += delta;
          yield { type: 'text_delta', delta };
        } else if (type === 'response.output_text.done') {
          yield { type: 'text_done', text: outputText };
        } else if (type === 'response.output_item.added') {
          const item = ev.item as { type?: string; id?: string; call_id?: string; name?: string } | undefined;
          if (item?.type === 'function_call' && item.name) {
            const resolvedCallId = item.call_id ?? item.id ?? '';
            const info = { callId: resolvedCallId, name: item.name };
            if (item.id) pendingCalls.set(item.id, info);
            if (item.call_id) pendingCalls.set(item.call_id, info);
          }
        } else if (type === 'response.function_call_arguments.delta') {
          // Sample actual input activity. Keep partial arguments out of the event stream.
          if (typeof ev.delta !== 'string' || !ev.delta.length) continue;
          const now = performance.now();
          nextToolActivityAt ??= now + TOOL_ACTIVITY_INTERVAL_MS;
          if (now >= nextToolActivityAt) {
            nextToolActivityAt = now + TOOL_ACTIVITY_INTERVAL_MS;
            yield { type: 'tool_argument_activity' };
          }
        } else if (type === 'response.function_call_arguments.done') {
          const itemId = (ev.item_id as string) ?? '';
          const evCallId = (ev.call_id as string) ?? '';
          const pending = pendingCalls.get(evCallId) ?? pendingCalls.get(itemId);
          const callId = evCallId || pending?.callId || itemId;
          const rawName = (ev.name as string) || pending?.name || '';
          const name = decodeToolName.get(rawName) ?? rawName;
          const argumentsJson = (ev.arguments as string) ?? '{}';
          let parsedArguments: unknown;
          try {
            parsedArguments = JSON.parse(argumentsJson);
          } catch {
            yield {
              type: 'error',
              code: 'INVALID_TOOL_ARGUMENTS_JSON',
              message: `Malformed JSON arguments for tool ${name}`,
              retryable: false,
            };
            return;
          }
          const call: ToolCallItem = { callId, name, argumentsJson, parsedArguments };
          completedToolCalls.push(call);
          yield { type: 'tool_call_ready', call };
        } else if (type === 'response.refusal.done') {
          yield { type: 'refusal', reason: (ev.refusal as string) ?? 'Refused by model' };
        } else if (type === 'response.incomplete') {
          const resp = ev.response as { incomplete_details?: { reason?: string } } | undefined;
          yield {
            type: 'incomplete',
            reason: resp?.incomplete_details?.reason ?? 'incomplete',
          };
          return;
        } else if (type === 'response.completed') {
          completed = true;
          const resp = ev.response as {
            id?: string;
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              input_tokens_details?: { cached_tokens?: number };
            };
          };
          if (resp?.id) responseId = resp.id;
          if (resp?.usage) {
            yield {
              type: 'usage',
              inputTokens: resp.usage.input_tokens ?? 0,
              outputTokens: resp.usage.output_tokens ?? 0,
              cachedTokens: resp.usage.input_tokens_details?.cached_tokens ?? 0,
            };
          }
          break;
        } else if (type === 'response.failed' || type === 'error') {
          const errObj = (ev.error as { code?: string; message?: string }) ?? {};
          yield {
            type: 'error',
            code: errObj.code ?? 'RESPONSE_FAILED',
            message: errObj.message ?? 'OpenAI response failed',
            retryable: errObj.code === 'rate_limit_exceeded' || errObj.code === 'server_error',
          };
          return;
        }
      }

      if (idle.signal.aborted || signal.aborted) throw new Error('Stream aborted');
      if (!completed) {
        yield { type: 'error', code: 'STREAM_INTERRUPTED', message: 'Response ended before completion', retryable: true };
        return;
      }
      yield {
        type: 'completed',
        responseId,
        outputText,
        toolCalls: completedToolCalls,
      };
    } catch (err) {
      const anyErr = err as { status?: number; code?: string; message?: string; name?: string };
      if (idle.signal.aborted && !signal.aborted) {
        yield { type: 'error', code: 'STREAM_IDLE_TIMEOUT', message: 'No response stream activity within the deadline', retryable: true };
        return;
      }
      if (signal.aborted || anyErr.name === 'AbortError') {
        yield {
          type: 'error',
          code: 'ABORTED',
          message: 'Request aborted',
          retryable: false,
        };
        return;
      }
      const status = anyErr.status;
      yield {
        type: 'error',
        code: anyErr.code ?? (status ? `HTTP_${status}` : 'PROVIDER_ERROR'),
        message: anyErr.message ?? 'Unknown OpenAI provider error',
        retryable: status === 429 || (status !== undefined && status >= 500),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
