import { describe, expect, it } from 'vitest';

import type { RunStatus } from '@agent-factory/contracts';

import {
  addCall,
  EMPTY_USAGE,
  MODEL_ID,
  pricedCall,
  usageStateOf,
  type CallUsage,
  type UsageState,
} from '../../src/entities/model-usage.ts';

const MODEL_ID_MAX_LENGTH = 64;
const ONE_MILLION = 1_000_000;

const callOf = (overrides: Partial<CallUsage> = {}): CallUsage => ({
  model: 'claude-sonnet-5-5',
  inputTokens: ONE_MILLION,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
  ...overrides,
});

describe('addCall', () => {
  it('adds every counter, the call and its cost to the usage', () => {
    const call = {
      model: 'claude-sonnet-5-5',
      inputTokens: ONE_MILLION,
      outputTokens: ONE_MILLION,
      cacheWrite5mTokens: ONE_MILLION,
      cacheWrite1hTokens: ONE_MILLION,
      cacheReadTokens: ONE_MILLION,
    };

    const usage = addCall({ usage: addCall({ usage: EMPTY_USAGE, call }), call });

    expect(usage).toEqual({
      inputTokens: 2 * ONE_MILLION,
      outputTokens: 2 * ONE_MILLION,
      cacheWrite5mTokens: 2 * ONE_MILLION,
      cacheWrite1hTokens: 2 * ONE_MILLION,
      cacheReadTokens: 2 * ONE_MILLION,
      modelCalls: 2,
      unknownCalls: 0,
      models: ['claude-sonnet-5-5'],
      costUsd: expect.closeTo(2 * (2 + 10 + 2.5 + 4 + 0.1)) as number,
    });
  });

  it('starts from an empty usage with no calls, no models and a cost of zero', () => {
    expect(EMPTY_USAGE).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
      modelCalls: 0,
      unknownCalls: 0,
      models: [],
      costUsd: 0,
    });
  });

  it('leaves the usage it was given untouched', () => {
    addCall({ usage: EMPTY_USAGE, call: callOf() });

    expect(EMPTY_USAGE.models).toEqual([]);
    expect(EMPTY_USAGE.modelCalls).toBe(0);
  });

  it('counts an unreadable call as unknown without changing tokens', () => {
    const before = addCall({ usage: EMPTY_USAGE, call: callOf() });

    const after = addCall({ usage: before, call: null });

    expect(after).toEqual({ ...before, unknownCalls: 1 });
    expect(addCall({ usage: after, call: null }).unknownCalls).toBe(2);
  });

  it('keeps costUsd null once one call had an unknown model, but still adds tokens', () => {
    const known = addCall({ usage: EMPTY_USAGE, call: callOf() });
    const unknown = addCall({
      usage: known,
      call: callOf({ model: 'gpt-6-luna', inputTokens: 5, outputTokens: 7 }),
    });
    const later = addCall({ usage: unknown, call: callOf({ inputTokens: 3 }) });

    expect(unknown.costUsd).toBeNull();
    expect(later.costUsd).toBeNull();
    expect(later.inputTokens).toBe(ONE_MILLION + 5 + 3);
    expect(later.outputTokens).toBe(7);
    expect(later.modelCalls).toBe(3);
    expect(later.unknownCalls).toBe(0);
  });

  it('nulls the cost for a call with no model, and adds its tokens', () => {
    const usage = addCall({ usage: EMPTY_USAGE, call: callOf({ model: null }) });

    expect(usage.costUsd).toBeNull();
    expect(usage.models).toEqual([]);
    expect(usage.inputTokens).toBe(ONE_MILLION);
    expect(usage.modelCalls).toBe(1);
  });

  it.each([
    ['upper case', 'Claude-Sonnet-5-5'],
    ['a space', 'claude sonnet'],
    ['a leading dash', '-claude'],
    ['a leading dot', '.claude'],
    ['an empty id', ''],
    ['a newline', 'claude\nsonnet'],
    ['a control character', 'claude\u0000sonnet'],
    ['a markup character', 'claude<script>'],
    ['one character past the limit', 'a'.repeat(MODEL_ID_MAX_LENGTH + 1)],
  ])('drops a model id that fails MODEL_ID (%s) and nulls the cost', (_label, model) => {
    const usage = addCall({ usage: EMPTY_USAGE, call: callOf({ model }) });

    expect(MODEL_ID.test(model)).toBe(false);
    expect(usage.models).toEqual([]);
    expect(usage.costUsd).toBeNull();
    expect(usage.inputTokens).toBe(ONE_MILLION);
    expect(usage.modelCalls).toBe(1);
  });

  it('lists an id of exactly the longest length, which has no price', () => {
    const model = 'a'.repeat(MODEL_ID_MAX_LENGTH);

    const usage = addCall({ usage: EMPTY_USAGE, call: callOf({ model }) });

    expect(usage.models).toEqual([model]);
    expect(usage.costUsd).toBeNull();
  });

  it('lists each model once, in the order first seen', () => {
    const calls = [
      callOf({ model: 'claude-sonnet-5-5' }),
      callOf({ model: 'claude-haiku-5-5' }),
      callOf({ model: 'claude-sonnet-5-5' }),
      callOf({ model: 'claude-haiku-5-5' }),
    ];

    const usage = calls.reduce((acc, call) => addCall({ usage: acc, call }), EMPTY_USAGE);

    expect(usage.models).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(usage.modelCalls).toBe(4);
  });

  it('lists a dated id as it came, since it is its own model to the reader', () => {
    const usage = addCall({
      usage: EMPTY_USAGE,
      call: callOf({ model: 'claude-sonnet-5-5-20261101' }),
    });

    expect(usage.models).toEqual(['claude-sonnet-5-5-20261101']);
    expect(usage.costUsd).toBeCloseTo(2);
  });
});

describe('pricedCall', () => {
  it('pricedCall normalizes and prices like addCall', () => {
    const call = callOf({ model: 'anthropic/claude-sonnet-5.5', outputTokens: ONE_MILLION });
    const unpriced = callOf({ model: 'gpt-6-luna' });
    const invalid = callOf({ model: 'Claude Sonnet' });

    expect(pricedCall({ call })).toEqual({
      model: 'claude-sonnet-5-5',
      costUsd: addCall({ usage: EMPTY_USAGE, call }).costUsd,
    });
    expect(pricedCall({ call: unpriced })).toEqual({ model: 'gpt-6-luna', costUsd: null });
    expect(pricedCall({ call: invalid })).toEqual({ model: null, costUsd: null });
  });
});

describe('usageStateOf', () => {
  it.each<[RunStatus, Date | null, number, boolean, UsageState]>([
    ['running', null, 0, false, 'live'],
    ['running', null, 3, false, 'live'],
    ['running', new Date(), 0, false, 'exact'],
    ['failed', new Date(), 0, false, 'exact'],
    ['failed', null, 0, false, 'at_least'],
    ['succeeded', new Date(), 2, false, 'at_least'],
    ['succeeded', new Date(), 0, false, 'exact'],
    ['running', new Date(), 1, false, 'at_least'],
    ['succeeded', new Date(), 0, true, 'at_least'],
    ['failed', new Date(), 0, true, 'at_least'],
  ])(
    'state of %s/%s/%s unknown calls/incomplete %s is %s',
    (status, usageFinalAt, unknownCalls, usageIncomplete, expected) => {
      expect(usageStateOf({ status, usageFinalAt, unknownCalls, usageIncomplete })).toBe(expected);
    },
  );
});
