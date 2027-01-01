import OpenAI, { type ClientOptions } from 'openai';

const origin = 'https://api.grok.com/v1';

/** Bind authorization only at the transport boundary, outside SDK logs and environment defaults. */
export function xaiClient(apiKey: string, timeout: number) {
  if (!/^xai-\S+$/i.test(apiKey)) throw new Error('XAI_API_KEY_NOT_CONFIGURED');
  const transport = async (url: string, init: RequestInit) => {
    const endpoint = String(url);
    if (endpoint !== origin + '/responses' && endpoint !== origin + '/models') {
      throw new Error('XAI_UNEXPECTED_ENDPOINT');
    }
    const response = await globalThis.fetch(endpoint, {
      method: init.method, signal: init.signal, body: init.body, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
    });
    if (response.ok) return response;
    // Error bodies can echo credentials or other input. Keep them out of SDK diagnostics.
    await response.body?.cancel();
    return new Response(null, { status: response.status });
  };
  return new OpenAI({
    baseURL: origin, apiKey: 'managed-by-transport', organization: null, project: null,
    // SDK v4 types require node-fetch extensions, while this transport uses only standard Fetch.
    timeout, maxRetries: 0, fetch: transport as unknown as ClientOptions['fetch'],
  });
}

export function xaiHttpStatus(err: unknown): number | undefined {
  if (err instanceof OpenAI.APIError && typeof err.status === 'number' &&
      Number.isInteger(err.status) && err.status >= 400 && err.status <= 599) return err.status;
}
