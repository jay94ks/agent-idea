import { createHash } from 'node:crypto';
import { redactSecrets } from '@agent-idea/workspace';
import { ResearchObservations, type ObservedResult } from './research-observations.js';

const limit = 24;
const emptyCounts = (): { completed: number; failed: number; lastHttpError?: ObservedResult['hostedError'] } =>
  ({ completed: 0, failed: 0 });

/** In-memory evidence for one milestone revision, set of generations and ownership/safety epochs. */
export class ResearchToolEvidence {
  private readonly attempts: Array<{
    attempt: number; web_search: ReturnType<typeof emptyCounts>; code_interpreter: ReturnType<typeof emptyCounts>;
  }> = [];
  private readonly searches: Array<{
    attempt: number; receiptId: string; sources: number; hasSummary: boolean; sourcePositions?: [number, number];
  }> = [];

  readonly milestone: string;
  // Neither the calling session nor its excerpts belong in serializable review evidence.
  #bound?: { key: string; observations: ResearchObservations };

  constructor(id: string) {
    // Plan IDs can be model supplied. Do not repeat paths, credentials or unbounded text in receipts.
    this.milestone = /^[\p{L}\p{N}._-]{1,96}$/u.test(id) && redactSecrets(id) === id
      ? id : 'opaque:' + createHash('sha256').update(id).digest('hex').slice(0, 16);
  }

  start(attempt: number) {
    if (this.attempts.at(-1)?.attempt !== attempt) {
      this.attempts.push({ attempt, web_search: emptyCounts(), code_interpreter: emptyCounts() });
    }
    return this;
  }

  bindExecutor(key: string) {
    if (this.#bound?.key !== key) {
      this.#bound = key ? { key, observations: new ResearchObservations() } : undefined;
    }
    return this;
  }

  executorContext(key: string) {
    return this.#bound?.key === key ? this.#bound.observations.context() : '';
  }

  /** Only count changes trigger a new shared row. Restore private observations on rebuild. */
  record(tool: string, result: ObservedResult, args?: unknown): boolean {
    const current = this.attempts.at(-1);
    if (!current) return false;
    this.#bound?.observations.record(current.attempt, tool, result, args);
    if (tool !== 'builtin.web_search' && tool !== 'builtin.code_interpreter') return false;
    const counts = tool === 'builtin.web_search' ? current.web_search : current.code_interpreter;
    counts[result.ok ? 'completed' : 'failed']++;
    if (!result.ok && result.hostedError) counts.lastHttpError = result.hostedError;
    const receipt = result.searchReceipt;
    if (tool === 'builtin.web_search' && result.ok && receipt && /^WS-[a-f0-9]{16}$/.test(receipt.id)) {
      const sources = receipt.sourceSha256.length;
      this.searches.push({
        attempt: current.attempt, receiptId: receipt.id, sources, hasSummary: receipt.hasSummary,
        ...(sources ? { sourcePositions: [1, sources] as [number, number] } : {}),
      });
      if (this.searches.length > limit) this.searches.shift();
    }
    return true;
  }

  /** The two roles see exactly the same projection. References from previous attempts stay attributed. */
  static context(records: readonly ResearchToolEvidence[]) {
    if (!records.length) return '';
    const included = records.slice(-limit);
    const counts = included.map(({ milestone, attempts }) => ({ milestone, attempts }));
    const searches = included.flatMap(({ milestone, searches }) => searches.map(r => ({ milestone, ...r })));
    const completed = included.reduce((sum, r) => sum + r.attempts.reduce((n, a) => n + a.web_search.completed, 0), 0);
    return [
      'RESEARCH_TOOL_EVIDENCE',
      'Recorded Executor calls by assignment and attempt: ' + JSON.stringify(counts),
      'Current research searches (last 24): ' + JSON.stringify(searches.slice(-limit)),
      'Omitted assignments: ' + (records.length - included.length) + '. Completed searches without listed IDs: ' + (completed - Math.min(searches.length, limit)) + '.',
      'Use the latest table for this run over recalled summaries. Counts are cumulative within each attempt. Do not add successive tables. An absent record or zero count cannot establish that a tool was never run. Failed calls do not establish completion.',
      'sourcePositions gives the inclusive one-based range for that receiptId. Search completion records retrieval only. Interpreter completion records execution only. Independently verify sources, calculations and claims. Never transfer a prior attempt’s outcome to a revised result.',
    ].join('\n');
  }
}
