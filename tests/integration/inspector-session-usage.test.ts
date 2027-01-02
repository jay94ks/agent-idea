import { describe, expect, it } from 'vitest';
import { isTokenCount, summarizeSessionUsage } from '../../apps/desktop/src/utils/session-usage.js';

describe('Inspector session usage', () => {
  it('keeps reported input and output separate from the WORK ledger and cache subset', () => {
    const snapshot = {
      budgetUsedTokens: 0,
      sessions: [
        { archived: false, totalInputTokens: 14_210, totalCachedTokens: 12_000, totalOutputTokens: 480 },
        { archived: true, totalInputTokens: 2_100, totalCachedTokens: 0, totalOutputTokens: 330 },
      ],
    };
    const expected = {
      count: 2, input: { tokens: 16_310, observed: 2 }, cached: { tokens: 12_000, observed: 2 },
      output: { tokens: 810, observed: 2 },
    };
    expect(summarizeSessionUsage(snapshot.sessions)).toEqual(expected);
    snapshot.budgetUsedTokens = 900;
    expect(summarizeSessionUsage(snapshot.sessions)).toEqual(expected);
  });

  it('distinguishes missing counters and partial observations from a reported zero', () => {
    expect(isTokenCount(0)).toBe(true);
    expect(isTokenCount(undefined)).toBe(false);
    expect(summarizeSessionUsage([]).input).toEqual({ tokens: undefined, observed: 0 });
    expect(summarizeSessionUsage([{ totalInputTokens: 0 }, { totalOutputTokens: 58 }])).toEqual({
      count: 2, input: { tokens: 0, observed: 1 }, cached: { tokens: undefined, observed: 0 },
      output: { tokens: 58, observed: 1 },
    });
  });

  it('rejects impossible cache counts without discarding independently usable data', () => {
    expect(summarizeSessionUsage([
      { totalInputTokens: 16, totalCachedTokens: 17, totalOutputTokens: -1 },
      { totalInputTokens: NaN, totalCachedTokens: 8, totalOutputTokens: 32 },
    ])).toEqual({
      count: 2, input: { tokens: 16, observed: 1 }, cached: { tokens: undefined, observed: 0 },
      output: { tokens: 32, observed: 1 },
    });
  });
});
