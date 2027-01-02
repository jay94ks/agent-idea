import { createHash } from 'node:crypto';
import type { ToolCallItem } from '@agent-idea/model-openai';
import type { LiveToolCallResult } from './live-tool-runner.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const minimumBytes = 4096;
const maxEntries = 24;
const windowLines = 40;
const windowChars = 4096;

// Locate the requested window without allocating an array for every line in a large file.
function range(body: string, startLine?: number) {
  let lines = 1, start = startLine === 1 ? 0 : -1, end = body.length;
  for (let i = body.indexOf('\n'); i >= 0; i = body.indexOf('\n', i + 1)) {
    if (startLine && lines === startLine + windowLines - 1) end = i;
    if (++lines === startLine) start = i + 1;
  }
  if (!startLine || start < 0) return { lines };
  const text = body.slice(start, Math.min(end, start + windowChars)).replace(/[\uD800-\uDBFF]$/, '');
  return { lines, startLine, text, truncated: start + text.length < body.length };
}

type Projection = { output: string; includesContent: boolean };

/** One Reviewer invocation. This only shapes the model response after an authorized read. */
export class ReviewReads {
  readonly #fullReads = new Map<string, { fingerprint: string; readIndex: number }>();

  project(call: ToolCallItem, result: Pick<LiveToolCallResult, 'ok' | 'output' | 'documentReadRef'>, readIndex: number): Projection | undefined {
    if (call.name !== 'workspace.read' && call.name !== 'documents.read') return;
    const args = call.parsedArguments as Record<string, unknown> | undefined;
    const ref = call.name === 'workspace.read' ? args?.path : args?.docRef;
    if (typeof ref !== 'string' || !ref) return;
    const key = digest(call.name + '\0' + ref);
    const previous = this.#fullReads.get(key);
    this.#fullReads.delete(key);
    // Failures and changed bindings must never cause an older body to be assumed current.
    if (!result.ok) return;
    const body = result.output;
    const bytes = Buffer.byteLength(body);
    const startLine = typeof args?.startLine === 'number' && Number.isSafeInteger(args.startLine) &&
      args.startLine > 0 && args.refresh !== true ? args.startLine : undefined;
    if (bytes < minimumBytes && !startLine) return;

    const textSha256 = digest(body);
    const fingerprint = digest(JSON.stringify([result.documentReadRef, textSha256]));
    const same = previous?.fingerprint === fingerprint;
    // Only an unabridged read starts suppression. An explicit section never hides a later full read.
    if (bytes >= minimumBytes && (!startLine || same)) {
      this.#fullReads.set(key, same && args?.refresh !== true ? previous : { fingerprint, readIndex });
      if (this.#fullReads.size > maxEntries) this.#fullReads.delete(this.#fullReads.keys().next().value!);
    }
    if (!startLine && (!same || args?.refresh === true)) return;

    const section = range(body, startLine);
    const status = !startLine ? 'UNCHANGED' : section.text === undefined ? 'OUT_OF_RANGE' : 'SECTION';
    return {
      includesContent: !!section.text,
      output: JSON.stringify({
        status, bytes, textSha256, ...section,
        matchingFullRead: same ? previous.readIndex : undefined,
        guidance: 'Gateway text only. Request startLine for up to 40 lines or refresh=true for the full text. A digest does not verify a claim.',
      }),
    };
  }
}
