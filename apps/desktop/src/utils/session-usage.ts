import type { SessionTimelineEntry } from '../types/runtime';

type SessionCounters = Pick<SessionTimelineEntry, 'totalInputTokens' | 'totalCachedTokens' | 'totalOutputTokens'>;

export function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Each snapshot replaces the previous one. Archived sessions still contribute usage. */
export function summarizeSessionUsage(sessions: readonly SessionCounters[]) {
  function sum(field: keyof SessionCounters) {
    let tokens = 0;
    let observed = 0;
    for (const session of sessions) {
      const value = session[field];
      if (!isTokenCount(value)) continue;
      if (field === 'totalCachedTokens' &&
          (!isTokenCount(session.totalInputTokens) || value > session.totalInputTokens)) continue;
      tokens += value;
      observed++;
    }
    return { tokens: observed && isTokenCount(tokens) ? tokens : undefined, observed };
  }
  return {
    count: sessions.length,
    input: sum('totalInputTokens'),
    cached: sum('totalCachedTokens'),
    output: sum('totalOutputTokens'),
  };
}
