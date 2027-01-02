import type { ModelEvent } from '@agent-idea/model-openai';

// Providers normally finish immediately on abort. Keep a short window for terminal
// usage and diagnostics, but don't hold a stopped project open on a stuck iterator.
export const STOP_DRAIN_MS = 2_000;
export async function* roleStream(events: AsyncIterable<ModelEvent>, signal: AbortSignal): AsyncGenerator<ModelEvent> {
  if (signal.aborted) return;
  const iterator = events[Symbol.asyncIterator]();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expire: (() => void) | undefined;
  let expired = false;
  let deadline = Infinity;
  let finished = false;
  const stop = () => {
    deadline = performance.now() + STOP_DRAIN_MS;
    timer = setTimeout(() => {
      expired = true;
      expire?.();
    }, STOP_DRAIN_MS);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    while (!expired && (!signal.aborted || performance.now() < deadline)) {
      const item = await new Promise<IteratorResult<ModelEvent> | undefined>((resolve, reject) => {
        expire = () => resolve(undefined);
        iterator.next().then(resolve, reject);
      });
      expire = undefined;
      if (!item) return;
      if (item.done) {
        finished = true;
        return;
      }
      // Some adapters flush activity before the terminal error. Suppress the
      // activity but allow that error or final metering to reach the caller.
      if (signal.aborted && item.value.type !== 'usage' && item.value.type !== 'error') continue;
      yield item.value;
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    signal.removeEventListener('abort', stop);
    if (timer) clearTimeout(timer);
    if (!finished && iterator.return) {
      if (signal.aborted) void Promise.resolve().then(() => iterator.return!()).catch(() => {});
      else await iterator.return();
    }
  }
}
