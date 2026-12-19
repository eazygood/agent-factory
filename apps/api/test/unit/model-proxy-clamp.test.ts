import { afterEach, describe, expect, it } from 'vitest';

import { respondBytes } from '../support/fake-anthropic.ts';
import {
  callProxy,
  replyJson,
  startHarness,
  stopHarnesses,
  type OpenedSession,
} from '../support/model-proxy-fixtures.ts';
import { jsonBody } from './usage-meter-fixtures.ts';

const HTTP_FORBIDDEN = 403;
const HTTP_OK = 200;
const BAD_REQUEST_STATUS = 400;
const MODEL = 'claude-sonnet-5-5';
const BIG_ASK_BODY = `{"model":"${MODEL}","max_tokens":16000,"messages":[]}`;
const ROOM_AFTER_COSTLY_CALL_USD = 0.1;
const TOO_LITTLE_FOR_A_REPLY_USD = 0.01;
// What $0.039 pays for at $10 per million output tokens, give or take float rounding.
const TOKENS_LEFT_MIN = 3_800;
const TOKENS_LEFT_MAX = 3_900;

// 30,000 input and 100 output tokens of Sonnet 5.5 cost $0.061.
const COSTLY_REPLY = jsonBody({
  model: MODEL,
  usage: { input_tokens: 30_000, output_tokens: 100 },
});

const ALLOWANCE_SPENT = {
  type: 'error',
  error: { type: 'permission_error', message: "The run's spending allowance is used up." },
};
const UNREADABLE_REQUEST = {
  type: 'error',
  error: {
    type: 'invalid_request_error',
    message: 'The proxy only forwards a message request that names a model and a max_tokens.',
  },
};

afterEach(stopHarnesses);

const send = ({ session, body }: { session: OpenedSession; body?: string }) =>
  callProxy({
    baseUrl: session.baseUrl,
    headers: session.authHeaders,
    ...(body === undefined ? {} : { body }),
  });

describe('model proxy output clamp', () => {
  it('lowers the next call to the output the allowance left can pay for', async () => {
    const { fake, open } = await startHarness();
    const session = open({ allowanceUsd: ROOM_AFTER_COSTLY_CALL_USD });

    fake.respondWith(respondBytes({ body: COSTLY_REPLY }));
    await send({ session });

    const second = await send({ session, body: BIG_ASK_BODY });
    const forwardedAsk = JSON.parse(fake.requests[1]?.body.toString() ?? '{}') as {
      max_tokens: number;
    };

    expect(second.status).toBe(HTTP_OK);
    expect(forwardedAsk.max_tokens).toBeGreaterThan(TOKENS_LEFT_MIN);
    expect(forwardedAsk.max_tokens).toBeLessThanOrEqual(TOKENS_LEFT_MAX);
  });

  it('refuses a call the allowance left cannot pay a useful reply for, as spent', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open({ allowanceUsd: TOO_LITTLE_FOR_A_REPLY_USD });
    const reply = await send({ session, body: BIG_ASK_BODY });

    expect(reply.status).toBe(HTTP_FORBIDDEN);
    expect(replyJson({ reply })).toEqual(ALLOWANCE_SPENT);
    expect(fake.requests).toHaveLength(0);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({
      refusal: 'allowance_spent',
    });
  });

  it('refuses a body it cannot bound with a 400 that is not a budget refusal', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const reply = await send({ session, body: 'not json' });

    expect(reply.status).toBe(BAD_REQUEST_STATUS);
    expect(replyJson({ reply })).toEqual(UNREADABLE_REQUEST);
    expect(fake.requests).toHaveLength(0);
    expect(await proxy.closeSession({ runId: session.runId })).toMatchObject({ refusal: null });
  });
});
