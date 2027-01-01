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
  maxOutputTokens?: number;
  store?: boolean;
  promptCacheKey?: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
  metadata?: Record<string, string>;
}

export type ModelEvent =
  | { type: 'text_delta'; delta: string }
  | { type: 'text_done'; text: string }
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
  readonly kind: 'openai' | 'scripted';
  runTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}
