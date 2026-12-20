import { describe, expect, it } from 'vitest';

import {
  CurrencySchema,
  RunBillingSchema,
  RunSummarySchema,
  RunUsageSchema,
  UsageTotalSchema,
} from '../src/index.ts';
import { RUN, TOTAL, USAGE, without } from './usage-fixtures.ts';

describe('RunUsageSchema', () => {
  it('accepts every state, a null cost and an empty model list', () => {
    for (const state of ['live', 'exact', 'at_least']) {
      expect(RunUsageSchema.parse({ ...USAGE, state }).state).toBe(state);
    }

    const unpriced = { ...USAGE, cost: null, models: [] };

    expect(RunUsageSchema.parse(unpriced)).toEqual(unpriced);
  });

  it('RunUsageSchema rejects negative tokens and an unknown state', () => {
    const counters = [
      'inputTokens',
      'outputTokens',
      'cacheWrite5mTokens',
      'cacheWrite1hTokens',
      'cacheReadTokens',
      'modelCalls',
      'unknownCalls',
    ];

    for (const field of counters) {
      expect(RunUsageSchema.safeParse({ ...USAGE, [field]: -1 }).success).toBe(false);
      expect(RunUsageSchema.safeParse({ ...USAGE, [field]: 1.5 }).success).toBe(false);
    }

    expect(RunUsageSchema.safeParse({ ...USAGE, cost: -0.01 }).success).toBe(false);
    expect(RunUsageSchema.safeParse({ ...USAGE, state: 'estimated' }).success).toBe(false);
    expect(RunUsageSchema.safeParse({ ...USAGE, state: 'AT_LEAST' }).success).toBe(false);
  });

  it('accepts the two billing modes and rejects a third', () => {
    expect(RunBillingSchema.options).toEqual(['api_key', 'subscription']);
    expect(RunUsageSchema.parse({ ...USAGE, billing: 'subscription' }).billing).toBe(
      'subscription',
    );
    expect(RunUsageSchema.safeParse({ ...USAGE, billing: 'mixed' }).success).toBe(false);
  });

  it('rejects usage that lacks a field', () => {
    for (const field of Object.keys(USAGE)) {
      expect(RunUsageSchema.safeParse(without({ from: USAGE, field })).success).toBe(false);
    }
  });
});

describe('RunSummarySchema currency', () => {
  it('names the currency of its cap and its usage', () => {
    expect(RunSummarySchema.parse(RUN).currency).toBe('USD');
  });

  it('rejects a run without a currency', () => {
    expect(RunSummarySchema.safeParse(without({ from: RUN, field: 'currency' })).success).toBe(
      false,
    );
  });
});

describe('RunSummarySchema usage', () => {
  it('carries the usage block, or null for a run whose agent never started', () => {
    expect(RunSummarySchema.parse(RUN).usage).toEqual(USAGE);
    expect(RunSummarySchema.parse({ ...RUN, usage: null }).usage).toBeNull();
  });

  it('rejects a run without the usage key', () => {
    expect(RunSummarySchema.safeParse(without({ from: RUN, field: 'usage' })).success).toBe(false);
  });
});

describe('CurrencySchema', () => {
  it('lists the one supported currency, as the CHECK constraints on repos and runs do', () => {
    expect(CurrencySchema.options).toEqual(['USD']);
  });

  it.each(['EUR', 'usd', '', null])('rejects %s', (currency) => {
    expect(CurrencySchema.safeParse(currency).success).toBe(false);
  });
});

describe('UsageTotalSchema', () => {
  it('accepts a total, and a null cost when a run had none', () => {
    expect(UsageTotalSchema.parse(TOTAL)).toEqual(TOTAL);

    const unknown = { ...TOTAL, cost: null, costUnknown: true, atLeast: true };

    expect(UsageTotalSchema.parse(unknown)).toEqual(unknown);
  });

  it('rejects negative or fractional counts and a negative cost', () => {
    for (const field of [
      'totalTokens',
      'inputTokens',
      'outputTokens',
      'cacheWriteTokens',
      'cacheReadTokens',
    ]) {
      expect(UsageTotalSchema.safeParse({ ...TOTAL, [field]: -1 }).success).toBe(false);
      expect(UsageTotalSchema.safeParse({ ...TOTAL, [field]: 0.5 }).success).toBe(false);
    }

    expect(UsageTotalSchema.safeParse({ ...TOTAL, cost: -1 }).success).toBe(false);
  });

  it('rejects a total without a currency, or in one that is not supported', () => {
    expect(UsageTotalSchema.safeParse(without({ from: TOTAL, field: 'currency' })).success).toBe(
      false,
    );
    expect(UsageTotalSchema.safeParse({ ...TOTAL, currency: 'EUR' }).success).toBe(false);
  });

  it.each(['atLeast', 'live', 'costUnknown'])(
    'rejects a total whose %s is not a boolean',
    (key) => {
      expect(UsageTotalSchema.safeParse({ ...TOTAL, [key]: 'yes' }).success).toBe(false);
    },
  );
});
