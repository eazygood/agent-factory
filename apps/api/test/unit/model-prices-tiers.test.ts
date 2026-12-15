import { describe, expect, it } from 'vitest';

import type { CallUsage } from '../../src/entities/model-usage.ts';
import { priceCall } from '../../src/entities/model-prices.ts';

const ONE_MILLION = 1_000_000;
const PRICE_PRECISION = 8;
const HAIKU_TIER_BOUNDARY = 100_000;
const ABOVE_BOUNDARY = HAIKU_TIER_BOUNDARY + 1;

// Haiku 5.5, $/MTok, written out so a changed table fails here instead of being copied along.
// Base: input 0.1, write5m 0.125, write1h 0.2, read 0.01, output 0.5.
// Tier above 100K prompt tokens: input 0.5, write5m 0.625, write1h 1, read 0.05, output 2.5.
const ZERO: CallUsage = {
  model: 'claude-haiku-5-5',
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

describe('priceCall for Haiku 5.5 tiers', () => {
  it('uses the base rates at exactly 100K prompt tokens', () => {
    const call = { ...ZERO, inputTokens: HAIKU_TIER_BOUNDARY };

    expect(priceCall({ call })).toBeCloseTo((100_000 * 0.1) / ONE_MILLION, PRICE_PRECISION);
  });

  it('uses the higher rates when a cache read tips the prompt over 100K', () => {
    const call = { ...ZERO, inputTokens: 1, cacheReadTokens: HAIKU_TIER_BOUNDARY };

    expect(priceCall({ call })).toBeCloseTo(
      (1 * 0.5 + 100_000 * 0.05) / ONE_MILLION,
      PRICE_PRECISION,
    );
  });

  it.each<[string, Partial<CallUsage>, number]>([
    ['input', { inputTokens: ABOVE_BOUNDARY }, (100_001 * 0.5) / ONE_MILLION],
    ['cache write 5m', { cacheWrite5mTokens: ABOVE_BOUNDARY }, (100_001 * 0.625) / ONE_MILLION],
    ['cache write 1h', { cacheWrite1hTokens: ABOVE_BOUNDARY }, (100_001 * 1) / ONE_MILLION],
    ['cache read', { cacheReadTokens: ABOVE_BOUNDARY }, (100_001 * 0.05) / ONE_MILLION],
  ])(
    'counts %s tokens towards the prompt and prices them at the tier rate',
    (_kind, tokens, cost) => {
      expect(priceCall({ call: { ...ZERO, ...tokens } })).toBeCloseTo(cost, PRICE_PRECISION);
    },
  );

  it('does not count output tokens towards the prompt', () => {
    const call = { ...ZERO, outputTokens: 200_000 };

    expect(priceCall({ call })).toBeCloseTo((200_000 * 0.5) / ONE_MILLION, PRICE_PRECISION);
  });

  it('prices all five token kinds at the base rates when the prompt sums to exactly 100K', () => {
    const call = {
      ...ZERO,
      inputTokens: 20_001,
      cacheWrite5mTokens: 20_002,
      cacheWrite1hTokens: 20_003,
      cacheReadTokens: 39_994,
      outputTokens: 7_005,
    };

    expect(priceCall({ call })).toBeCloseTo(
      (20_001 * 0.1 + 20_002 * 0.125 + 20_003 * 0.2 + 39_994 * 0.01 + 7_005 * 0.5) / ONE_MILLION,
      PRICE_PRECISION,
    );
  });

  it('prices all five token kinds at the tier rates when the prompt sums past 100K', () => {
    const call = {
      ...ZERO,
      inputTokens: 20_001,
      cacheWrite5mTokens: 20_002,
      cacheWrite1hTokens: 20_003,
      cacheReadTokens: 39_995,
      outputTokens: 7_005,
    };

    expect(priceCall({ call })).toBeCloseTo(
      (20_001 * 0.5 + 20_002 * 0.625 + 20_003 * 1 + 39_995 * 0.05 + 7_005 * 2.5) / ONE_MILLION,
      PRICE_PRECISION,
    );
  });
});
