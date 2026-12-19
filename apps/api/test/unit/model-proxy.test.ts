import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { addCall, EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { respondBytes, respondParts } from '../support/fake-anthropic.ts';
import {
  callProxy,
  REQUEST_BODY,
  startCall,
  startHarness,
  stopHarnesses,
} from '../support/model-proxy-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';
import {
  ANTHROPIC_CALL_2,
  CALL_1_STREAM,
  CALL_1_USAGE,
  OPUS_MODEL,
  callOf,
  deltaEvent,
  frame,
  jsonBody,
  startEvent,
  stream,
} from './usage-meter-fixtures.ts';

const WAIT = { timeoutMs: 2_000, intervalMs: 10 };
const SETTLE_MS = 50;

const SMALL_USAGE = { input_tokens: 5, output_tokens: 1 };
const SMALL_START = frame({ event: startEvent({ model: OPUS_MODEL, usage: SMALL_USAGE }) });

const CALL_2_STREAM = stream({
  events: [
    startEvent({ model: OPUS_MODEL, usage: ANTHROPIC_CALL_2.start }),
    deltaEvent({ usage: ANTHROPIC_CALL_2.delta }),
  ],
});
const CALL_2_USAGE = callOf({
  model: OPUS_MODEL,
  inputTokens: 2,
  outputTokens: 12,
  cacheWrite5mTokens: 133,
  cacheReadTokens: 18740,
});

afterEach(stopHarnesses);

describe('model proxy forwarding', () => {
  it('matches /v1/messages?beta=true and forwards the query unchanged', async () => {
    const { fake, open } = await startHarness();
    const session = open();

    fake.respondWith(respondBytes({ body: jsonBody({ model: OPUS_MODEL, usage: SMALL_USAGE }) }));

    const withQuery = '/v1/messages?beta=true&q=a%20b&flag';
    const reply = await callProxy({
      baseUrl: session.baseUrl,
      path: withQuery,
      headers: session.authHeaders,
    });
    const bare = await callProxy({
      baseUrl: session.baseUrl,
      path: '/v1/messages',
      headers: session.authHeaders,
    });

    expect([reply.status, bare.status]).toEqual([200, 200]);
    expect(fake.requests.map((request) => [request.method, request.url])).toEqual([
      ['POST', withQuery],
      ['POST', '/v1/messages'],
    ]);
    expect(fake.requests[0]?.body.toString()).toBe(REQUEST_BODY);
  });

  it('streams the SSE body through byte-for-byte and calls onUsage with the running totals', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const parts = [CALL_1_STREAM.slice(0, 50), CALL_1_STREAM.slice(50, 170)];

    fake.respondWith(respondParts({ parts: [...parts, CALL_1_STREAM.slice(170)] }));

    const first = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    fake.respondWith(respondParts({ parts: [CALL_2_STREAM] }));

    const second = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    const { usage } = await proxy.closeSession({ runId: session.runId });
    const afterFirst = addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE });
    const afterSecond = addCall({ usage: afterFirst, call: CALL_2_USAGE });

    expect(first.body.toString()).toBe(CALL_1_STREAM);
    expect(first.headers['content-type']).toBe('text/event-stream');
    expect(second.body.toString()).toBe(CALL_2_STREAM);
    expect(session.onUsage.mock.calls).toEqual([[afterFirst], [afterSecond]]);
    expect(usage).toEqual(afterSecond);
  });

  it('passes a 429 and a mid-stream error event through unchanged; counts only reported usage', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const limited = JSON.stringify({ type: 'error', error: { type: 'rate_limit_error' } });
    const errorFrame =
      'event: error\ndata: {"type":"error","error":{"type":"overloaded_error"}}\n\n';
    const broken = SMALL_START + errorFrame;

    fake.respondWith(respondBytes({ status: 429, headers: { 'retry-after': '7' }, body: limited }));

    const first = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    expect(first.status).toBe(429);
    expect(first.headers['retry-after']).toBe('7');
    expect(first.body.toString()).toBe(limited);
    expect(session.onUsage).not.toHaveBeenCalled();

    fake.respondWith(respondParts({ parts: [SMALL_START, errorFrame] }));

    const second = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    const { usage } = await proxy.closeSession({ runId: session.runId });

    expect(second.body.toString()).toBe(broken);
    expect(usage).toMatchObject({
      modelCalls: 1,
      unknownCalls: 0,
      inputTokens: 5,
      outputTokens: 1,
    });
  });

  it('client disconnect mid-stream aborts upstream and keeps usage seen so far', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();

    fake.respondWith(respondParts({ parts: [SMALL_START, new Promise<void>(() => undefined)] }));

    const { request, response } = startCall({
      baseUrl: session.baseUrl,
      headers: session.authHeaders,
    });
    const reply = await response;

    reply.on('error', () => undefined);
    await once(reply, 'data');
    request.destroy();
    await waitFor({
      check: () => Promise.resolve(fake.requests[0]?.closedEarly === true),
      ...WAIT,
    });

    const { usage } = await proxy.closeSession({ runId: session.runId });

    expect(usage).toMatchObject({
      modelCalls: 1,
      unknownCalls: 0,
      inputTokens: 5,
      outputTokens: 1,
    });
    expect(session.onUsage).toHaveBeenCalledTimes(1);
  });

  it('closeSession waits for an in-flight response and returns its usage', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const gate = Promise.withResolvers<void>();

    fake.respondWith(
      respondParts({
        parts: [CALL_1_STREAM.slice(0, 120), gate.promise, CALL_1_STREAM.slice(120)],
      }),
    );

    const pending = callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    await waitFor({ check: () => Promise.resolve(fake.requests.length === 1), ...WAIT });

    let closed = false;
    const closing = proxy.closeSession({ runId: session.runId }).then(({ usage }) => {
      closed = true;

      return usage;
    });

    await sleep(SETTLE_MS);

    expect(closed).toBe(false);
    gate.resolve();

    const usage = await closing;

    expect((await pending).body.toString()).toBe(CALL_1_STREAM);
    expect(usage).toEqual(addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE }));
  });
});
