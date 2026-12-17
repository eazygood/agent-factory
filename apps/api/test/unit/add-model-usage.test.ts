import { describe, expect, it } from 'vitest';

import { addModelUsage, EMPTY_USAGE, type ModelUsage } from '../../src/entities/model-usage.ts';

const FIRST_SESSION: ModelUsage = {
  inputTokens: 100,
  outputTokens: 10,
  cacheWrite5mTokens: 5,
  cacheWrite1hTokens: 4,
  cacheReadTokens: 3,
  modelCalls: 2,
  unknownCalls: 1,
  models: ['claude-sonnet-5-5'],
  costUsd: 0.01,
};

const SECOND_SESSION: ModelUsage = {
  inputTokens: 50,
  outputTokens: 20,
  cacheWrite5mTokens: 1,
  cacheWrite1hTokens: 2,
  cacheReadTokens: 7,
  modelCalls: 3,
  unknownCalls: 2,
  models: ['claude-sonnet-5-5', 'claude-haiku-5-5'],
  costUsd: 0.005,
};

describe('addModelUsage', () => {
  it('adds two usages', () => {
    expect(addModelUsage({ base: FIRST_SESSION, session: SECOND_SESSION })).toEqual({
      inputTokens: 150,
      outputTokens: 30,
      cacheWrite5mTokens: 6,
      cacheWrite1hTokens: 6,
      cacheReadTokens: 10,
      modelCalls: 5,
      unknownCalls: 3,
      models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
      costUsd: expect.closeTo(0.015) as number,
    });
  });

  it('lists the models of both sides once, sorted', () => {
    const base = { ...FIRST_SESSION, models: ['claude-sonnet-5-5', 'claude-opus-5-5'] };

    expect(addModelUsage({ base, session: SECOND_SESSION }).models).toEqual([
      'claude-haiku-5-5',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
    ]);
  });

  it.each([
    ['the base', { ...FIRST_SESSION, costUsd: null }, SECOND_SESSION],
    ['the session', FIRST_SESSION, { ...SECOND_SESSION, costUsd: null }],
    ['both sides', { ...FIRST_SESSION, costUsd: null }, { ...SECOND_SESSION, costUsd: null }],
  ])('has no cost when it is unknown on %s, but still adds the tokens', (_label, base, session) => {
    const total = addModelUsage({ base, session });

    expect(total.costUsd).toBeNull();
    expect(total.inputTokens).toBe(150);
  });

  it('gives the session back, with its models sorted, on top of an empty base', () => {
    expect(addModelUsage({ base: EMPTY_USAGE, session: SECOND_SESSION })).toEqual({
      ...SECOND_SESSION,
      models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
    });
  });

  it('leaves both usages it was given untouched', () => {
    addModelUsage({ base: FIRST_SESSION, session: SECOND_SESSION });

    expect(FIRST_SESSION.models).toEqual(['claude-sonnet-5-5']);
    expect(SECOND_SESSION.models).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
  });
});
