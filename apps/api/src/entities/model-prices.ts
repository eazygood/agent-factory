import type { Currency } from '@agent-factory/contracts';

import type { CallUsage } from './model-usage.ts';

const TOKENS_PER_MTOK = 1_000_000;
const HAIKU_5_5_TIER_ABOVE_TOKENS = 100_000;
const VENDOR_PREFIX = 'anthropic/';
const CONTEXT_SUFFIX = /\[[^[\]]*\]$/;
const DATE_SUFFIX = /-\d{8}$/;

// What every price below is written in. A run in another currency cannot be priced from it.
export const PRICE_CURRENCY: Currency = 'USD';

// Per million tokens, in PRICE_CURRENCY.
export type ModelRates = {
  input: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
};

export type ModelPrice = {
  base: ModelRates;
  tier?: { aboveTokens: number; rates: ModelRates };
};

const OPUS_5_RATES: ModelRates = {
  input: 5,
  cacheWrite5m: 6.25,
  cacheWrite1h: 10,
  cacheRead: 0.5,
  output: 25,
};

const SONNET_5_RATES: ModelRates = {
  input: 2,
  cacheWrite5m: 2.5,
  cacheWrite1h: 4,
  cacheRead: 0.2,
  output: 10,
};

// Source: https://platform.claude.com/docs/en/about-claude/pricing, fetched 2026-12-14 and
// cross-checked against OpenRouter's public model list the same day. A model id that is not a
// key here, or key plus -YYYYMMDD, has no price: a near neighbour's rates would be a guess.
export const MODEL_PRICES: Record<string, ModelPrice> = {
  'claude-fable-5-2': {
    base: { input: 8, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2, output: 40 },
  },
  'claude-fable-5-1': {
    base: { input: 10, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 0.25, output: 50 },
  },
  'claude-fable-5': {
    base: { input: 10, cacheWrite5m: 12.5, cacheWrite1h: 20, cacheRead: 1, output: 50 },
  },
  'claude-opus-5-5': {
    base: { input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20 },
  },
  'claude-opus-5': { base: OPUS_5_RATES },
  'claude-opus-4-8': { base: OPUS_5_RATES },
  'claude-opus-4-7': { base: OPUS_5_RATES },
  'claude-opus-4-6': { base: OPUS_5_RATES },
  'claude-opus-4-5': { base: OPUS_5_RATES },
  // Three times the Opus 5 family's rate, so this key must stay distinct from theirs.
  'claude-opus-4-1': {
    base: { input: 15, cacheWrite5m: 18.75, cacheWrite1h: 30, cacheRead: 1.5, output: 75 },
  },
  'claude-sonnet-5-5': {
    base: { input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 },
  },
  'claude-sonnet-5': { base: SONNET_5_RATES },
  'claude-sonnet-4-6': {
    base: { input: 3, cacheWrite5m: 3.75, cacheWrite1h: 6, cacheRead: 0.3, output: 15 },
  },
  // The tier applies when input + cache writes + cache reads exceed aboveTokens; the price
  // at exactly aboveTokens is unverified, and the base tier is assumed.
  'claude-haiku-5-5': {
    base: { input: 0.1, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, output: 0.5 },
    tier: {
      aboveTokens: HAIKU_5_5_TIER_ABOVE_TOKENS,
      rates: { input: 0.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05, output: 2.5 },
    },
  },
  'claude-haiku-4-5': {
    base: { input: 1, cacheWrite5m: 1.25, cacheWrite1h: 2, cacheRead: 0.1, output: 5 },
  },
};

// OpenRouter spells a model as `anthropic/claude-opus-5.5` and Claude Code adds `[1m]`.
// Exported so a call's id is listed in this form, not as it arrived.
export const normalizeModelId = ({ model }: { model: string }): string => {
  const unprefixed = model.startsWith(VENDOR_PREFIX) ? model.slice(VENDOR_PREFIX.length) : model;

  return unprefixed.replace(CONTEXT_SUFFIX, '').replaceAll('.', '-');
};

// hasOwn, so an id like "constructor" cannot resolve to something inherited.
const lookupPrice = ({ id }: { id: string }): ModelPrice | null =>
  Object.hasOwn(MODEL_PRICES, id) ? (MODEL_PRICES[id] ?? null) : null;

const findPrice = ({ model }: { model: string }): ModelPrice | null => {
  const id = normalizeModelId({ model });

  return lookupPrice({ id }) ?? lookupPrice({ id: id.replace(DATE_SUFFIX, '') });
};

export const hasPrice = ({ model }: { model: string }): boolean => findPrice({ model }) !== null;

// The dearest rate the model can charge for an output token, in dollars. A call's prompt size
// picks the tier and is not known before the call, so a bound on the output cost takes the top.
export const maxOutputPricePerToken = ({ model }: { model: string }): number | null => {
  const price = findPrice({ model });

  if (price === null) {
    return null;
  }

  return Math.max(price.base.output, price.tier?.rates.output ?? 0) / TOKENS_PER_MTOK;
};

const promptTokens = ({ call }: { call: CallUsage }): number =>
  call.inputTokens + call.cacheWrite5mTokens + call.cacheWrite1hTokens + call.cacheReadTokens;

const ratesFor = ({ price, call }: { price: ModelPrice; call: CallUsage }): ModelRates => {
  if (!price.tier) {
    return price.base;
  }

  return promptTokens({ call }) > price.tier.aboveTokens ? price.tier.rates : price.base;
};

export const priceCall = ({ call }: { call: CallUsage }): number | null => {
  if (call.model === null) {
    return null;
  }

  const price = findPrice({ model: call.model });

  if (!price) {
    return null;
  }

  const rates = ratesFor({ price, call });

  return (
    (call.inputTokens * rates.input +
      call.outputTokens * rates.output +
      call.cacheWrite5mTokens * rates.cacheWrite5m +
      call.cacheWrite1hTokens * rates.cacheWrite1h +
      call.cacheReadTokens * rates.cacheRead) /
    TOKENS_PER_MTOK
  );
};
