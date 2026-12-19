import { afterEach, describe, expect, it } from 'vitest';

import { isAllowanceSpent } from '../../src/adapters/model/proxy-allowance.ts';
import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { respondBytes } from '../support/fake-anthropic.ts';
import {
  callProxy,
  replyJson,
  startHarness,
  stopHarnesses,
  type OpenedSession,
} from '../support/model-proxy-fixtures.ts';
import { callOf, jsonBody } from './usage-meter-fixtures.ts';

const HTTP_FORBIDDEN = 403;
const HTTP_OK = 200;
const MODEL = 'claude-sonnet-5-5';
const SMALL_ALLOWANCE_USD = 0.05;
const ROOMY_ALLOWANCE_USD = 1;
const COUNT_TOKENS_PATH = '/v1/messages/count_tokens';
const UNPRICED_BODY = '{"model":"claude-unknown-9","max_tokens":64000,"messages":[]}';

// 30,000 input and 100 output tokens of Sonnet 5.5 cost $0.061, more than the small allowance.
const COSTLY_REPLY = jsonBody({
  model: MODEL,
  usage: { input_tokens: 30_000, output_tokens: 100 },
});
const CHEAP_REPLY = jsonBody({ model: MODEL, usage: { input_tokens: 5, output_tokens: 1 } });
const UNREADABLE_REPLY = 'not json';

const ALLOWANCE_SPENT = {
  type: 'error',
  error: { type: 'permission_error', message: "The run's spending allowance is used up." },
};
const UNPRICED_MODEL = {
  type: 'error',
  error: { type: 'permission_error', message: 'The requested model has no price.' },
};

afterEach(stopHarnesses);

const send = ({ session, body, path }: { session: OpenedSession; body?: string; path?: string }) =>
  callProxy({
    baseUrl: session.baseUrl,
    headers: session.authHeaders,
    ...(body === undefined ? {} : { body }),
    ...(path === undefined ? {} : { path }),
  });

describe('isAllowanceSpent', () => {
  const spentCall = callOf({ model: MODEL });

  it('is spent when the call could not be read, whatever the cost so far', () => {
    expect(isAllowanceSpent({ usage: EMPTY_USAGE, call: null, allowanceUsd: 1 })).toBe(true);
  });

  it('is spent when the cost is unknown', () => {
    const usage = { ...EMPTY_USAGE, costUsd: null };

    expect(isAllowanceSpent({ usage, call: spentCall, allowanceUsd: 1 })).toBe(true);
  });

  it('is spent from the allowance up, and not below it', () => {
    const at = { ...EMPTY_USAGE, costUsd: 0.5 };

    expect(isAllowanceSpent({ usage: at, call: spentCall, allowanceUsd: 0.5 })).toBe(true);
    expect(isAllowanceSpent({ usage: at, call: spentCall, allowanceUsd: 0.500001 })).toBe(false);
  });
});

describe('model proxy allowance', () => {
  it('refuses the next call once the allowance is spent', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: SMALL_ALLOWANCE_USD });

    fake.respondWith(respondBytes({ body: COSTLY_REPLY }));

    const first = await send({ session });
    const second = await send({ session });

    expect(first.status).toBe(HTTP_OK);
    expect(second.status).toBe(HTTP_FORBIDDEN);
    expect(replyJson({ reply: second })).toEqual(ALLOWANCE_SPENT);
    expect(fake.requests).toHaveLength(1);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({
      refusal: 'allowance_spent',
      usage: { modelCalls: 1 },
    });
  });

  it('forwards calls while the cost stays under the allowance', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: ROOMY_ALLOWANCE_USD });

    fake.respondWith(respondBytes({ body: CHEAP_REPLY }));

    const replies = [await send({ session }), await send({ session }), await send({ session })];

    expect(replies.map((reply) => reply.status)).toEqual([HTTP_OK, HTTP_OK, HTTP_OK]);
    expect(fake.requests).toHaveLength(replies.length);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({ refusal: null });
  });

  it('an unreadable usage reply spends the allowance', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: ROOMY_ALLOWANCE_USD });

    fake.respondWith(respondBytes({ body: UNREADABLE_REPLY }));

    const first = await send({ session });
    const second = await send({ session });

    expect(first.status).toBe(HTTP_OK);
    expect(second.status).toBe(HTTP_FORBIDDEN);
    expect(fake.requests).toHaveLength(1);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({
      refusal: 'allowance_spent',
      usage: { unknownCalls: 1 },
    });
  });

  it('a session never refused closes with refusal null, even when its last call crossed the line', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: SMALL_ALLOWANCE_USD });

    fake.respondWith(respondBytes({ body: COSTLY_REPLY }));
    await send({ session });

    const closed = await proxy.closeSession({ runId: session.runId });

    expect(closed.refusal).toBeNull();
    expect(closed.usage.costUsd).toBeGreaterThan(SMALL_ALLOWANCE_USD);
  });

  it('an allowance of nothing refuses the first call', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: 0 });
    const reply = await send({ session });

    expect(reply.status).toBe(HTTP_FORBIDDEN);
    expect(fake.requests).toHaveLength(0);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({
      refusal: 'allowance_spent',
    });
  });

  it('refuses an unpriced model before forwarding', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const reply = await send({ session, body: UNPRICED_BODY });

    expect(reply.status).toBe(HTTP_FORBIDDEN);
    expect(replyJson({ reply })).toEqual(UNPRICED_MODEL);
    expect(fake.requests).toHaveLength(0);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({
      refusal: 'unpriced_model',
    });
  });

  it('keeps the first refusal when a later call is refused for another reason', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: SMALL_ALLOWANCE_USD });

    fake.respondWith(respondBytes({ body: COSTLY_REPLY }));
    await send({ session });
    await send({ session });

    const unpriced = await send({ session, body: UNPRICED_BODY });

    expect(replyJson({ reply: unpriced })).toEqual(ALLOWANCE_SPENT);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({
      refusal: 'allowance_spent',
    });
  });

  it('count_tokens is not policed: it ignores the allowance and the body policy', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: 0 });

    fake.respondWith(respondBytes({ body: '{"input_tokens":12}' }));

    const reply = await send({ session, path: COUNT_TOKENS_PATH, body: UNPRICED_BODY });

    expect(reply.status).toBe(HTTP_OK);
    expect(fake.requests.map((request) => [request.url, request.body.toString()])).toEqual([
      [COUNT_TOKENS_PATH, UNPRICED_BODY],
    ]);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({ refusal: null });
  });
});
