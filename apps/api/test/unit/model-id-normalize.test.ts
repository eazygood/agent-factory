import { describe, expect, it } from 'vitest';

import { normalizeModelId, priceCall } from '../../src/entities/model-prices.ts';
import { addCall, EMPTY_USAGE, type CallUsage } from '../../src/entities/model-usage.ts';

const ONE_MILLION = 1_000_000;
const SMALL_PROMPT_TOKENS = 10_000;
const PRICE_PRECISION = 8;

const callOf = (overrides: Partial<CallUsage> = {}): CallUsage => ({
  model: 'claude-opus-5-5',
  inputTokens: ONE_MILLION,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
  ...overrides,
});

describe('normalizeModelId', () => {
  it.each([
    ['anthropic/claude-opus-5.5', 'claude-opus-5-5'],
    ['anthropic/claude-opus-5.5[1m]', 'claude-opus-5-5'],
    ['claude-opus-5-5[1m]', 'claude-opus-5-5'],
    ['claude-opus-5.5', 'claude-opus-5-5'],
    ['anthropic/claude-sonnet-5.5-20261101', 'claude-sonnet-5-5-20261101'],
    ['claude-opus-5-5', 'claude-opus-5-5'],
  ])('turns %s into %s', (model, expected) => {
    expect(normalizeModelId({ model })).toBe(expected);
  });
});

describe('priceCall for OpenRouter slugs', () => {
  it.each([
    ['anthropic/claude-opus-5.5', 4],
    ['anthropic/claude-haiku-5.5', 0.1],
    ['anthropic/claude-sonnet-4.6', 3],
    ['anthropic/claude-haiku-5.5-20261007', 0.1],
    ['anthropic/claude-opus-5.5[1m]', 4],
    ['claude-opus-5-5[1m]', 4],
    ['claude-opus-5.5', 4],
    ['anthropic/claude-haiku-4.5', 1],
  ])('prices the slug %s at $%s per million input tokens', (model, inputRate) => {
    const call = callOf({ model, inputTokens: SMALL_PROMPT_TOKENS });

    expect(priceCall({ call })).toBeCloseTo(
      (inputRate * SMALL_PROMPT_TOKENS) / ONE_MILLION,
      PRICE_PRECISION,
    );
  });

  it.each([
    '~anthropic/claude-opus-latest',
    'openai/gpt-6-luna',
    'deepseek/deepseek-v4.1-flash',
    'anthropic/anthropic/claude-opus-5.5',
    'anthropic/',
    'google/claude-opus-5.5',
  ])('prices the slug %s as unknown', (model) => {
    expect(priceCall({ call: callOf({ model }) })).toBeNull();
  });
});

describe('addCall with a model slug', () => {
  it('lists an OpenRouter slug once, as the normalized id, and keeps a real cost', () => {
    const call = callOf({ model: 'anthropic/claude-opus-5.5' });

    const usage = addCall({ usage: addCall({ usage: EMPTY_USAGE, call }), call });

    expect(usage.models).toEqual(['claude-opus-5-5']);
    expect(usage.modelCalls).toBe(2);
    expect(usage.costUsd).toBeCloseTo(2 * 4, PRICE_PRECISION);
  });

  it('lists claude-opus-5.5 and claude-opus-5-5 as one model', () => {
    const dotted = addCall({ usage: EMPTY_USAGE, call: callOf({ model: 'claude-opus-5.5' }) });

    const usage = addCall({ usage: dotted, call: callOf({ model: 'claude-opus-5-5' }) });

    expect(dotted.models).toEqual(['claude-opus-5-5']);
    expect(usage.models).toEqual(['claude-opus-5-5']);
    expect(usage.costUsd).toBeCloseTo(2 * 4, PRICE_PRECISION);
  });

  it.each(['claude-opus-5-5[1m]', 'anthropic/claude-opus-5.5[1m]'])(
    'lists %s without the context suffix and keeps a real cost',
    (model) => {
      const usage = addCall({ usage: EMPTY_USAGE, call: callOf({ model }) });

      expect(usage.models).toEqual(['claude-opus-5-5']);
      expect(usage.costUsd).toBeCloseTo(4, PRICE_PRECISION);
    },
  );

  it('keeps the date on a dated slug, which prices at its undated rates', () => {
    const call = callOf({ model: 'anthropic/claude-sonnet-5.5-20261101' });

    const usage = addCall({ usage: EMPTY_USAGE, call });

    expect(usage.models).toEqual(['claude-sonnet-5-5-20261101']);
    expect(usage.costUsd).toBeCloseTo(2, PRICE_PRECISION);
  });

  it('lists a normalized Anthropic id the table does not price, and nulls the cost', () => {
    const usage = addCall({
      usage: EMPTY_USAGE,
      call: callOf({ model: 'anthropic/claude-opus-5.9' }),
    });

    expect(usage.models).toEqual(['claude-opus-5-9']);
    expect(usage.costUsd).toBeNull();
  });

  it.each([
    'openrouter/foo-bar',
    'openai/gpt-6-luna',
    'deepseek/deepseek-v4.1-flash',
    'anthropic/',
    'anthropic/anthropic/claude-opus-5.5',
    'anthropic/Claude-Opus-5.5',
  ])('treats the slug %s as an unknown model: not listed, cost null for good', (model) => {
    const known = addCall({ usage: EMPTY_USAGE, call: callOf() });

    const unknown = addCall({ usage: known, call: callOf({ model, inputTokens: 5 }) });
    const later = addCall({ usage: unknown, call: callOf() });

    expect(unknown.models).toEqual(['claude-opus-5-5']);
    expect(unknown.costUsd).toBeNull();
    expect(later.costUsd).toBeNull();
    expect(later.inputTokens).toBe(2 * ONE_MILLION + 5);
    expect(later.modelCalls).toBe(3);
  });
});
