import { createHash } from 'node:crypto';

export function modelProviderId(modelId: string): 'openai' | 'anthropic' | 'xai' {
  const id = modelId.trim();
  if (/^grok(?:-|$)/i.test(id)) return 'xai';
  return /^claude-/i.test(id) ? 'anthropic' : 'openai';
}

export function apiToolName(name: string): string {
  if (/^[A-Za-z0-9_-]{1,64}$/.test(name)) return name;
  const suffix = createHash('sha256').update(name).digest('hex').slice(0, 12);
  return name.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 51) + '_' + suffix;
}

export interface ToolDefinition {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict?: boolean;
}

export interface ToolCallItem {
  callId: string;
  name: string;
  argumentsJson: string;
  parsedArguments?: unknown;
}

export interface ToolCallOutputItem {
  type: 'function_call_output';
  call_id: string;
  output: string;
}

export interface ToolCallInputItem {
  type: 'function_call';
  call_id: string;
  name: string;
  arguments: string;
}

export type InputContentPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string; detail?: 'low' | 'high' | 'auto' }
  | { type: 'input_file'; filename: string; file_data?: string; file_id?: string };

export interface ModelTurnRequest {
  model: string;
  instructions: string;
  input: Array<
    | { role: 'user' | 'assistant' | 'developer'; content: string | InputContentPart[] }
    | ToolCallInputItem
    | ToolCallOutputItem
  >;
  tools?: ToolDefinition[];
  allowedTools?: string[];
  toolChoiceNone?: boolean;
  /** Keep Claude's signed tool schemas intact while reserving a terminal submission. */
  anthropicSubmission?: 'report.submit' | 'review.submit_verdict';
  maxOutputTokens?: number;
  /** A bounded advisory session can opt out of SDK-level retries. */
  disableRetries?: boolean;
  store?: boolean;
  promptCacheKey?: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
  metadata?: Record<string, string>;
}

export type ModelEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'text_done'; text: string }
  | { type: 'tool_argument_activity' }
  | { type: 'tool_call_ready'; call: ToolCallItem }
  | { type: 'refusal'; reason: string }
  | { type: 'incomplete'; reason: string }
  | {
      type: 'usage';
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
    }
  | { type: 'completed'; responseId: string; outputText: string; toolCalls: ToolCallItem[] }
  | { type: 'error'; code: string; message: string; retryable: boolean };

export interface ModelProvider {
  readonly kind: 'openai' | 'anthropic' | 'xai' | 'scripted';
  runTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}
