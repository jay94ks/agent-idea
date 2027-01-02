import Anthropic from '@anthropic-ai/sdk';
import { apiToolName as toolName, modelProviderId } from './provider.js';
import type { InputContentPart, ModelEvent, ModelProvider, ModelTurnRequest, ToolCallItem } from './provider.js';

type Block = Anthropic.ContentBlockParam;
type Message = Anthropic.MessageParam;

// Never echo upstream messages. They can contain request data and credentials.
function requestFailure(error: unknown): string {
  const generic = 'Claude Messages request failed';
  if (!(error instanceof Anthropic.APIError) || error.status !== 400) return generic;
  const reason = error.message.toLowerCase();
  for (const [pattern, category] of [
    [/credit balance|billing/, 'account billing'],
    [/signature|thinking block|redacted_thinking/, 'continuation signature'],
    [/tool_result|tool_use_id|tool_use.*immediately/, 'tool result ordering'],
    [/prompt is too long|context window|max_tokens|maximum context/, 'token limit'],
    [/input_schema|tools\.[0-9]+/, 'tool schema'],
    [/image|document.source|media_type/, 'attachment format'],
    [/messages\.[0-9]+|content block|non-empty content/, 'message content'],
  ] as const) {
    if (pattern.test(reason)) return generic + ' (' + category + ')';
  }
  return generic;
}

function inputBlock(part: InputContentPart): Block {
  if (part.type === 'input_text') return { type: 'text', text: part.text };
  const url = part.type === 'input_image' ? part.image_url : part.file_data;
  const match = url?.match(/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/);
  const media_type = match?.[1], data = match?.[2];
  if (media_type && data) {
    if (part.type === 'input_image' && (media_type === 'image/png' || media_type === 'image/jpeg' ||
      media_type === 'image/webp' || media_type === 'image/gif')) {
      return { type: 'image', source: { type: 'base64', media_type, data } };
    }
    if (part.type === 'input_file') {
      if (media_type === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type, data } };
      if (['text/plain', 'text/markdown', 'application/json'].includes(media_type)) {
        return { type: 'text', text: JSON.stringify({ attachment: part.filename, untrustedText: Buffer.from(data, 'base64').toString('utf8') }) };
      }
    }
  }
  throw new Error('UNSUPPORTED_ATTACHMENT');
}

// History uses interleaved function_call + output pairs. Messages requires a single
// assistant turn followed immediately by a user turn containing every result.
function toMessages(input: ModelTurnRequest['input'], continuations: Map<string, Block[]>): Message[] {
  const messages: Message[] = [];
  let calls: Anthropic.ToolUseBlockParam[] = [];
  let results: Anthropic.ToolResultBlockParam[] = [];
  const flush = () => {
    if (!calls.length && !results.length) return;
    if (!calls.length || results.length !== calls.length ||
      calls.some((c, i) => c.id !== results[i]?.tool_use_id)) throw new Error('UNPAIRED_TOOL_RESULT');
    messages.push({ role: 'assistant', content: continuations.get(calls[0]!.id) ?? calls },
      { role: 'user', content: results });
    calls = [];
    results = [];
  };
  for (const item of input) {
    if ('role' in item) {
      flush();
      const content = typeof item.content === 'string' ? [{ type: 'text' as const, text: item.content }] :
        item.content.map(inputBlock);
      if (item.role === 'developer') content.unshift({ type: 'text', text: '[Runtime guidance]' });
      const visible = content.filter(b => b.type !== 'text' || b.text.trim());
      if (visible.length) messages.push({ role: item.role === 'assistant' ? 'assistant' : 'user', content: visible });
    } else if (item.type === 'function_call') {
      if (calls.length && continuations.has(item.call_id)) flush();
      calls.push({ type: 'tool_use', id: item.call_id, name: toolName(item.name), input: JSON.parse(item.arguments) });
    } else {
      results.push({ type: 'tool_result', tool_use_id: item.call_id, content: item.output || ' ' });
    }
  }
  flush();
  if (messages[0]?.role === 'assistant') messages.unshift({ role: 'user', content: '[Prior session history]' });
  return messages;
}

export class AnthropicMessagesProvider implements ModelProvider {
  readonly kind = 'anthropic' as const;
  private readonly client: Anthropic;
  private readonly idleTimeoutMs: number;
  // Scope to this role invocation. Opaque signed blocks never enter IPC or persistent chat.
  private readonly continuations = new Map<string, Block[]>();

  constructor(options: { apiKey: string; baseURL?: string; idleTimeoutMs?: number }) {
    if (/^xai-/i.test(options.apiKey.trim())) throw new Error('ANTHROPIC_API_KEY_NOT_CONFIGURED');
    this.client = new Anthropic({ apiKey: options.apiKey, authToken: null, maxRetries: 0,
      baseURL: options.baseURL ?? 'https://api.anthropic.com' });
    this.idleTimeoutMs = options.idleTimeoutMs ?? 180_000;
  }

  async *runTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const idle = new AbortController();
    const timer = setTimeout(() => idle.abort(), this.idleTimeoutMs);
    timer.unref();
    try {
      if (modelProviderId(request.model) !== 'anthropic') throw new Error('INVALID_CLAUDE_MODEL');
      const names = new Map<string, string>();
      // Signed continuations bind the tool definitions. Disable calls without changing
      // those definitions when a final summary follows an assistant tool turn.
      const continuing = request.input.some(i => 'type' in i && i.type === 'function_call' && this.continuations.has(i.call_id));
      const tools = (request.tools ?? []).filter(t => (!request.toolChoiceNone || continuing) &&
        (!request.allowedTools || request.allowedTools.includes(t.name))).map(t => {
        const name = toolName(t.name);
        if (names.has(name)) throw new Error('DUPLICATE_TOOL');
        names.set(name, t.name);
        return { name, description: t.description, input_schema: { ...t.parameters, type: 'object' as const } };
      });
      const required = request.anthropicSubmission;
      if (required && (request.toolChoiceNone || !tools.some(t => names.get(t.name) === required))) {
        throw new Error('SUBMISSION_NOT_OFFERED');
      }
      const stream = this.client.messages.stream({
        model: request.model, max_tokens: request.maxOutputTokens ?? 16_384,
        system: request.instructions ? [{ type: 'text', text: request.instructions, cache_control: { type: 'ephemeral' } }] : undefined,
        messages: toMessages(request.input, this.continuations),
        ...(tools.length ? { tools } : {}),
        ...(required ? { tool_choice: { type: 'tool' as const, name: toolName(required), disable_parallel_tool_use: true } }
          : tools.length && request.toolChoiceNone ? { tool_choice: { type: 'none' as const } } : {}),
      }, { signal: AbortSignal.any([signal, idle.signal]) });
      let lastActivity = -Infinity;
      for await (const event of stream) {
        timer.refresh();
        if (event.type !== 'content_block_delta') continue;
        if (event.delta.type === 'text_delta') yield { type: 'text_delta', delta: event.delta.text };
        if (event.delta.type === 'input_json_delta' && event.delta.partial_json && Date.now() - lastActivity >= 10_000) {
          lastActivity = Date.now();
          yield { type: 'tool_argument_activity' };
        }
      }
      const message = await stream.finalMessage();
      const u = message.usage;
      const cachedTokens = u.cache_read_input_tokens ?? 0;
      yield { type: 'usage', inputTokens: u.input_tokens + cachedTokens + (u.cache_creation_input_tokens ?? 0),
        cachedTokens, outputTokens: u.output_tokens };
      if (message.stop_reason !== 'end_turn' && message.stop_reason !== 'tool_use' && message.stop_reason !== 'stop_sequence') {
        yield { type: 'incomplete', reason: message.stop_reason ?? 'NO_STOP_REASON' };
        return;
      }
      let outputText = '';
      const toolCalls: ToolCallItem[] = [];
      for (const block of message.content) {
        if (block.type === 'text') outputText += block.text;
        if (block.type !== 'tool_use') continue;
        const name = names.get(block.name);
        if (request.toolChoiceNone || !name || (required && (name !== required || toolCalls.length > 0)) ||
            toolCalls.some(c => c.callId === block.id)) throw new Error('UNEXPECTED_TOOL');
        toolCalls.push({ callId: block.id, name, parsedArguments: block.input, argumentsJson: JSON.stringify(block.input) });
      }
      if ((message.stop_reason === 'tool_use') !== !!toolCalls.length) throw new Error('INVALID_TOOL_TURN');
      if (toolCalls.length) this.continuations.set(toolCalls[0]!.callId, message.content as Block[]);
      else this.continuations.clear();
      if (outputText) yield { type: 'text_done', text: outputText };
      for (const call of toolCalls) yield { type: 'tool_call_ready', call };
      yield { type: 'completed', responseId: message.id, outputText, toolCalls };
    } catch (err) {
      const status = err instanceof Anthropic.APIError ? err.status : undefined;
      const code = signal.aborted ? 'ABORTED' : idle.signal.aborted ? 'STREAM_IDLE_TIMEOUT' :
        status ? 'ANTHROPIC_HTTP_' + status : 'ANTHROPIC_REQUEST_FAILED';
      yield { type: 'error', code, message: requestFailure(err),
        retryable: !signal.aborted && (idle.signal.aborted || status === 429 || (status ?? 0) >= 500) };
    } finally { clearTimeout(timer); }
  }
}
