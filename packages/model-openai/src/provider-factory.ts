import { AnthropicMessagesProvider } from './anthropic-provider.js';
import { OpenAIResponsesProvider } from './openai-provider.js';
import { XaiResponsesProvider } from './xai-provider.js';
import { modelProviderId, type ModelProvider } from './provider.js';

type Keys = {
  openAiApiKey?: string | null;
  anthropicApiKey?: string | null;
  xaiApiKey?: string | null;
};

export function providerForModel(model: string, keys: Keys): ModelProvider {
  switch (modelProviderId(model)) {
    case 'xai':
      if (!keys.xaiApiKey) throw new Error('XAI_API_KEY_NOT_CONFIGURED');
      return new XaiResponsesProvider({ apiKey: keys.xaiApiKey });
    case 'anthropic':
      if (!keys.anthropicApiKey) throw new Error('ANTHROPIC_API_KEY_NOT_CONFIGURED');
      return new AnthropicMessagesProvider({ apiKey: keys.anthropicApiKey });
    case 'openai':
      if (!keys.openAiApiKey) throw new Error('OPENAI_API_KEY_NOT_CONFIGURED');
      return new OpenAIResponsesProvider({ apiKey: keys.openAiApiKey });
  }
}
