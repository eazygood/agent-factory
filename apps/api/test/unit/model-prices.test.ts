import { describe, expect, it } from 'vitest';

import type { CallUsage } from '../../src/entities/model-usage.ts';
import {
  hasPrice,
  maxOutputPricePerToken,
  MODEL_PRICES,
  priceCall,
} from '../../src/entities/model-prices.ts';

const ONE_MILLION = 1_000_000;
const PRICE_PRECISION = 8;
const SPIKE_TWO_CALL_COST = 0.099829;
const SPIKE_COST_PRECISION = 6;
const SONNET_5_5_OUTPUT_PRICE_PER_TOKEN = 0.00001;
const HAIKU_5_5_TIER_OUTPUT_PRICE_PER_TOKEN = 0.0000025;

const ZERO: CallUsage = {
  model: null,
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};
const ONE_M_INPUT: CallUsage = { ...ZERO, inputTokens: ONE_MILLION };

const priceOf = ({ model }: { model: string | null }): number | null =>
  priceCall({ call: { ...ONE_M_INPUT, model } });

describe('priceCall', () => {
  it('prices a Sonnet 5.5 call at its rates', () => {
    const call = {
      model: 'claude-sonnet-5-5',
      inputTokens: ONE_MILLION,
      outputTokens: ONE_MILLION,
      cacheWrite5mTokens: ONE_MILLION,
      cacheWrite1hTokens: ONE_MILLION,
      cacheReadTokens: ONE_MILLION,
    };

    expect(priceCall({ call })).toBeCloseTo(2 + 10 + 2.5 + 4 + 0.1, PRICE_PRECISION);
  });

  it('matches a key exactly or with a -YYYYMMDD date suffix, and nothing looser', () => {
    expect(priceOf({ model: 'claude-sonnet-5-5-20261101' })).toBeCloseTo(2, PRICE_PRECISION);
    expect(priceOf({ model: 'claude-opus-4-1-20250805' })).toBeCloseTo(15, PRICE_PRECISION);
    expect(priceOf({ model: 'claude-opus-5-9' })).toBeNull();
    expect(priceOf({ model: 'claude-sonnet-5' })).toBeCloseTo(2, PRICE_PRECISION);
  });

  it.each([
    ['a date suffix twice', 'claude-sonnet-5-5-20261101-20261101'],
    ['a short date suffix', 'claude-sonnet-5-5-2026110'],
    ['a trailing word', 'claude-sonnet-5-5-latest'],
    ['a trailing letter', 'claude-sonnet-5-5x'],
    ['the removed claude-opus-4 key', 'claude-opus-4'],
    ['the removed claude-opus-4 key with a date', 'claude-opus-4-20250514'],
    ['an inherited property', 'constructor'],
    ['the prototype key', '__proto__'],
  ])('prices %s as unknown', (_label, model) => {
    expect(priceOf({ model })).toBeNull();
  });

  it('prices the two real Opus 5.5 calls the spike captured at $0.099829 together', () => {
    const call1 = {
      model: 'claude-opus-5-5',
      inputTokens: 2,
      outputTokens: 73,
      cacheWrite5mTokens: 18_740,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    };
    const call2 = {
      model: 'claude-opus-5-5',
      inputTokens: 2,
      outputTokens: 12,
      cacheWrite5mTokens: 133,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 18_740,
    };

    expect((priceCall({ call: call1 }) ?? 0) + (priceCall({ call: call2 }) ?? 0)).toBeCloseTo(
      SPIKE_TWO_CALL_COST,
      SPIKE_COST_PRECISION,
    );
  });

  it('returns null for an unknown model and for no model', () => {
    expect(priceOf({ model: 'gpt-6-luna' })).toBeNull();
    expect(priceOf({ model: null })).toBeNull();
    expect(priceOf({ model: '' })).toBeNull();
  });
});

describe('hasPrice', () => {
  it.each(['claude-sonnet-5-5', 'anthropic/claude-opus-5.5', 'claude-haiku-4-5-20251001[1m]'])(
    'has a price for %s',
    (model) => {
      expect(hasPrice({ model })).toBe(true);
    },
  );

  it.each(['claude-unknown-9', 'claude-sonnet-5-5-latest', 'constructor', ''])(
    'has no price for %s',
    (model) => {
      expect(hasPrice({ model })).toBe(false);
    },
  );
});

describe('MODEL_PRICES', () => {
  it('has positive prices for every entry, and a tier that costs more than its base', () => {
    const entries = Object.entries(MODEL_PRICES);

    expect(entries.length).toBeGreaterThan(0);

    for (const [model, { base, tier }] of entries) {
      for (const rate of Object.values(base)) {
        expect(rate, `${model} base`).toBeGreaterThan(0);
      }

      if (!tier) {
        continue;
      }

      expect(tier.aboveTokens, `${model} tier boundary`).toBeGreaterThan(0);
      expect(tier.rates.input, `${model} tier`).toBeGreaterThan(base.input);
      expect(tier.rates.output, `${model} tier`).toBeGreaterThan(base.output);
    }
  });

  it('lists every model id in lower case with dashes, as normalization produces them', () => {
    for (const model of Object.keys(MODEL_PRICES)) {
      expect(model).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('pins the rates of every entry the spike verified', () => {
    const rates = ({ model }: { model: string }): number[] => {
      const { base } = MODEL_PRICES[model]!;

      return [base.input, base.cacheWrite5m, base.cacheWrite1h, base.cacheRead, base.output];
    };

    expect(rates({ model: 'claude-fable-5-2' })).toEqual([8, 10, 16, 0.2, 40]);
    expect(rates({ model: 'claude-fable-5-1' })).toEqual([10, 12.5, 20, 0.25, 50]);
    expect(rates({ model: 'claude-fable-5' })).toEqual([10, 12.5, 20, 1, 50]);
    expect(rates({ model: 'claude-opus-5-5' })).toEqual([4, 5, 8, 0.2, 20]);
    expect(rates({ model: 'claude-opus-5' })).toEqual([5, 6.25, 10, 0.5, 25]);
    expect(rates({ model: 'claude-opus-4-1' })).toEqual([15, 18.75, 30, 1.5, 75]);
    expect(rates({ model: 'claude-sonnet-5-5' })).toEqual([2, 2.5, 4, 0.1, 10]);
    expect(rates({ model: 'claude-sonnet-5' })).toEqual([2, 2.5, 4, 0.2, 10]);
    expect(rates({ model: 'claude-sonnet-4-6' })).toEqual([3, 3.75, 6, 0.3, 15]);
    expect(rates({ model: 'claude-haiku-5-5' })).toEqual([0.1, 0.125, 0.2, 0.01, 0.5]);
    expect(rates({ model: 'claude-haiku-4-5' })).toEqual([1, 1.25, 2, 0.1, 5]);
  });

  it.each(['claude-opus-4-5', 'claude-opus-4-6', 'claude-opus-4-7', 'claude-opus-4-8'])(
    'prices %s like claude-opus-5',
    (model) => {
      expect(MODEL_PRICES[model]).toEqual(MODEL_PRICES['claude-opus-5']);
    },
  );
});

describe('maxOutputPricePerToken', () => {
  it('is the model output rate per token, in the OpenRouter and dated spellings too', () => {
    for (const model of ['claude-sonnet-5-5', 'anthropic/claude-sonnet-5.5']) {
      expect(maxOutputPricePerToken({ model })).toBeCloseTo(SONNET_5_5_OUTPUT_PRICE_PER_TOKEN, 10);
    }
  });

  it('takes the dearest tier a model can charge', () => {
    expect(maxOutputPricePerToken({ model: 'claude-haiku-5-5' })).toBeCloseTo(
      HAIKU_5_5_TIER_OUTPUT_PRICE_PER_TOKEN,
      10,
    );
  });

  it('is null for a model with no price', () => {
    expect(maxOutputPricePerToken({ model: 'claude-unknown-9' })).toBeNull();
  });
});
