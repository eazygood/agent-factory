import { afterEach, describe, expect, it } from 'vitest';

import { applyBodyPolicy } from '../../src/adapters/model/proxy-body-policy.ts';
import {
  MAX_OUTPUT_TOKENS_PER_CALL,
  MIN_THINKING_BUDGET_TOKENS,
  THINKING_HEADROOM_TOKENS,
} from '../../src/adapters/model/proxy-constants.ts';
import { callProxy, startHarness, stopHarnesses } from '../support/model-proxy-fixtures.ts';

const MODEL = 'claude-sonnet-5-5';
const OVER_LARGE_MAX_TOKENS = 64_000;
const SMALL_MAX_TOKENS = 4_096;
const OVER_LARGE_BUDGET_TOKENS = 40_000;
const ROOMY_REMAINING_USD = 1_000;
const FIVE_THOUSAND_TOKENS_USD = 0.05;
const ONE_THOUSAND_TOKENS_USD = 0.01;

afterEach(stopHarnesses);

// What the upstream received, and the content-length header it came with.
const forwarded = async ({ body }: { body: string }) => {
  const { fake, open } = await startHarness();
  const session = open();

  await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders, body });

  const request = fake.requests[0];

  return {
    text: request?.body.toString(),
    contentLength: request?.headers['content-length'],
    byteLength: request?.body.length,
  };
};

const parsed = ({ text }: { text: string | undefined }): Record<string, unknown> =>
  JSON.parse(text ?? '') as Record<string, unknown>;

describe('model proxy body policy', () => {
  it('lowers an over-large max_tokens', async () => {
    const body = JSON.stringify({
      model: MODEL,
      max_tokens: OVER_LARGE_MAX_TOKENS,
      messages: [{ role: 'user', content: 'hi' }],
    });
    const { text, contentLength, byteLength } = await forwarded({ body });

    expect(parsed({ text })).toEqual({
      model: MODEL,
      max_tokens: MAX_OUTPUT_TOKENS_PER_CALL,
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(contentLength).toBe(String(byteLength));
  });

  it.each([SMALL_MAX_TOKENS, MAX_OUTPUT_TOKENS_PER_CALL])(
    'leaves a max_tokens of %i byte-identical',
    async (maxTokens) => {
      const body = `{ "model": "${MODEL}",  "max_tokens": ${maxTokens} ,"messages":[] }`;

      expect((await forwarded({ body })).text).toBe(body);
    },
  );

  it('lowers thinking.budget_tokens below the new max_tokens', async () => {
    const body = JSON.stringify({
      model: MODEL,
      max_tokens: OVER_LARGE_MAX_TOKENS,
      thinking: { type: 'enabled', budget_tokens: OVER_LARGE_BUDGET_TOKENS },
    });
    const { text } = await forwarded({ body });

    expect(parsed({ text })).toMatchObject({
      max_tokens: MAX_OUTPUT_TOKENS_PER_CALL,
      thinking: {
        type: 'enabled',
        budget_tokens: MAX_OUTPUT_TOKENS_PER_CALL - THINKING_HEADROOM_TOKENS,
      },
    });
  });

  it('never lowers thinking.budget_tokens below its minimum', async () => {
    const body = JSON.stringify({
      model: MODEL,
      max_tokens: MIN_THINKING_BUDGET_TOKENS + 1,
      thinking: { type: 'enabled', budget_tokens: MIN_THINKING_BUDGET_TOKENS * 2 },
    });
    const { text } = await forwarded({ body });

    expect(parsed({ text })).toMatchObject({
      max_tokens: MIN_THINKING_BUDGET_TOKENS + 1,
      thinking: { budget_tokens: MIN_THINKING_BUDGET_TOKENS },
    });
  });

  it('leaves a thinking budget that already fits byte-identical', async () => {
    const body = `{"model":"${MODEL}","max_tokens":8000, "thinking":{"type":"enabled","budget_tokens":4000}}`;

    expect((await forwarded({ body })).text).toBe(body);
  });
});

describe('applyBodyPolicy', () => {
  const decide = ({
    body,
    remainingUsd = ROOMY_REMAINING_USD,
  }: {
    body: string;
    remainingUsd?: number;
  }) => applyBodyPolicy({ body: Buffer.from(body), remainingUsd });
  const forwardedJson = ({ policy }: { policy: ReturnType<typeof decide> }) =>
    policy.kind === 'forward'
      ? (JSON.parse(policy.body.toString()) as Record<string, unknown>)
      : null;

  it('refuses a model with no price whatever else the body says', () => {
    expect(decide({ body: '{"model":"claude-unknown-9"}' })).toEqual({
      kind: 'refuse',
      reason: 'unpriced_model',
    });
  });

  it('lets a priced model through, in the OpenRouter and dated spellings too', () => {
    for (const model of ['anthropic/claude-sonnet-5.5', 'claude-haiku-4-5-20251001']) {
      expect(
        decide({ body: JSON.stringify({ model, max_tokens: SMALL_MAX_TOKENS }) }),
      ).toMatchObject({
        kind: 'forward',
      });
    }
  });

  it.each([
    ['is not JSON', 'not json'],
    ['is a JSON array', `[{"model":"${MODEL}","max_tokens":4096}]`],
    ['has no model', '{"max_tokens":4096,"messages":[]}'],
    ['has a model that is not a string', '{"model":7,"max_tokens":4096}'],
    ['has no max_tokens', `{"model":"${MODEL}","messages":[]}`],
    ['has a max_tokens that is not a number', `{"model":"${MODEL}","max_tokens":"4096"}`],
  ])('refuses a body that %s, because it cannot be bounded', (_name, body) => {
    expect(decide({ body })).toEqual({ kind: 'refuse', reason: 'unreadable_request' });
  });

  // Sonnet 5.5 output costs $10 per million tokens, so $0.05 pays for 5,000 tokens.
  it('lowers max_tokens to the output the remaining allowance can pay for', () => {
    const body = JSON.stringify({ model: MODEL, max_tokens: 16_000, messages: [] });

    expect(
      forwardedJson({ policy: decide({ body, remainingUsd: FIVE_THOUSAND_TOKENS_USD }) }),
    ).toMatchObject({ max_tokens: 5_000 });
  });

  it('leaves a max_tokens the remaining allowance can pay for byte-identical', () => {
    const body = `{ "model": "${MODEL}", "max_tokens": 4000 ,"messages":[] }`;
    const policy = decide({ body, remainingUsd: FIVE_THOUSAND_TOKENS_USD });

    expect(policy.kind === 'forward' && policy.body.toString()).toBe(body);
  });

  it('lowers a thinking budget that would no longer fit the lowered max_tokens', () => {
    const body = JSON.stringify({
      model: MODEL,
      max_tokens: 16_000,
      thinking: { type: 'enabled', budget_tokens: 12_000 },
    });
    const policy = decide({ body, remainingUsd: FIVE_THOUSAND_TOKENS_USD });

    expect(forwardedJson({ policy })).toMatchObject({
      max_tokens: 5_000,
      thinking: { budget_tokens: 5_000 - THINKING_HEADROOM_TOKENS },
    });
  });

  it('prices the output at the dearest rate the model can charge', () => {
    // Haiku 5.5 charges $0.50 per million output tokens, and $2.50 once the prompt is large.
    const body = JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 32_000 });
    const policy = decide({ body, remainingUsd: FIVE_THOUSAND_TOKENS_USD });

    expect(forwardedJson({ policy })).toMatchObject({ max_tokens: 20_000 });
  });

  it('refuses a call whose ask the remaining allowance cannot pay a useful reply for', () => {
    const body = JSON.stringify({ model: MODEL, max_tokens: 16_000 });

    expect(decide({ body, remainingUsd: ONE_THOUSAND_TOKENS_USD })).toEqual({
      kind: 'refuse',
      reason: 'allowance_spent',
    });
  });

  it('lets a small ask through when it is all the remaining allowance has to pay', () => {
    const body = JSON.stringify({ model: MODEL, max_tokens: 500 });

    expect(decide({ body, remainingUsd: ONE_THOUSAND_TOKENS_USD })).toMatchObject({
      kind: 'forward',
    });
  });
});
