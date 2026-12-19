import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';

import { addCall, EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import {
  DESTROY_CONNECTION,
  respondBytes,
  respondParts,
  type UpstreamResponder,
} from '../support/fake-anthropic.ts';
import { callProxy, startHarness, stopHarnesses } from '../support/model-proxy-fixtures.ts';
import {
  CALL_1_STREAM,
  CALL_1_USAGE,
  ERROR_NOT_FOUND,
  OPUS_MODEL,
  frame,
  jsonBody,
  startEvent,
} from './usage-meter-fixtures.ts';

const JSON_USAGE = { input_tokens: 7, output_tokens: 9 };
const ZSTD_BYTES = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x24, 0x01, 0x09, 0x00, 0x00, 0x42]);
const GARBAGE_BYTES = Buffer.from('this is not a gzip stream at all');
const JSON_CALL = {
  model: OPUS_MODEL,
  inputTokens: 7,
  outputTokens: 9,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};
const PING = frame({ event: { type: 'ping' } });

afterEach(stopHarnesses);

const callWith = async ({ responder }: { responder: UpstreamResponder }) => {
  const harness = await startHarness();
  const session = harness.open();

  harness.fake.respondWith(responder);

  const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
  const { usage } = await harness.proxy.closeSession({ runId: session.runId });

  return { reply, usage, session };
};

describe('model proxy content encodings', () => {
  it('a gzip response that arrives anyway is passed through unchanged and still metered', async () => {
    const json = gzipSync(jsonBody({ model: OPUS_MODEL, usage: JSON_USAGE }));
    const sse = gzipSync(CALL_1_STREAM);
    const headers = { 'content-encoding': 'gzip' };

    const asJson = await callWith({ responder: respondBytes({ headers, body: json }) });
    const asSse = await callWith({
      responder: respondParts({
        headers,
        parts: [sse.subarray(0, 40), sse.subarray(40)],
      }),
    });

    expect(asJson.reply.body.equals(json)).toBe(true);
    expect(asJson.reply.headers['content-encoding']).toBe('gzip');
    expect(asJson.usage).toEqual(addCall({ usage: EMPTY_USAGE, call: JSON_CALL }));
    expect(asSse.reply.body.equals(sse)).toBe(true);
    expect(asSse.usage).toEqual(addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE }));
    expect(asSse.session.onUsage).toHaveBeenCalledTimes(1);
  });

  it('deflate and br responses are decoded for metering and passed through unchanged', async () => {
    const encoders = [
      { encoding: 'deflate', encode: deflateSync },
      { encoding: 'br', encode: brotliCompressSync },
    ];

    for (const { encoding, encode } of encoders) {
      const body = encode(jsonBody({ model: OPUS_MODEL, usage: JSON_USAGE }));
      const { reply, usage } = await callWith({
        responder: respondBytes({ headers: { 'content-encoding': encoding }, body }),
      });

      expect(reply.body.equals(body), encoding).toBe(true);
      expect(usage, encoding).toEqual(addCall({ usage: EMPTY_USAGE, call: JSON_CALL }));
    }
  });

  it('a gzip response that cannot be decoded is passed through and counts as one unknown call', async () => {
    const { reply, usage } = await callWith({
      responder: respondBytes({ headers: { 'content-encoding': 'gzip' }, body: GARBAGE_BYTES }),
    });

    expect(reply.body.equals(GARBAGE_BYTES)).toBe(true);
    expect(usage).toMatchObject({ modelCalls: 0, unknownCalls: 1 });
  });

  it('a zstd response is passed through and counts as one unknown call', async () => {
    const { reply, usage, session } = await callWith({
      responder: respondBytes({ headers: { 'content-encoding': 'zstd' }, body: ZSTD_BYTES }),
    });

    expect(reply.body.equals(ZSTD_BYTES)).toBe(true);
    expect(reply.headers['content-encoding']).toBe('zstd');
    expect(usage).toMatchObject({ modelCalls: 0, unknownCalls: 1 });
    expect(session.onUsage).toHaveBeenCalledTimes(1);
  });
});

describe('model proxy unmetered answers', () => {
  it('a 400, 404, 429 or 500 upstream answer adds no call and no unknown call', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();

    for (const status of [400, 404, 429, 500]) {
      fake.respondWith(respondBytes({ status, body: ERROR_NOT_FOUND }));

      const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

      expect(reply.status).toBe(status);
    }

    expect(session.onUsage).not.toHaveBeenCalled();
    expect((await proxy.closeSession({ runId: session.runId })).usage).toEqual(EMPTY_USAGE);
  });

  // An unreadable 2xx spends the session's allowance, so each one needs a session of its own.
  it.each([
    {
      name: 'a JSON answer without usage',
      responder: respondBytes({ body: '{"id":"msg_1","type":"message"}' }),
      truncated: false,
    },
    {
      name: 'a stream cut off after a ping',
      responder: respondParts({ parts: [PING, DESTROY_CONNECTION] }),
      truncated: true,
    },
    {
      name: 'a plain text answer',
      responder: respondBytes({ contentType: 'text/plain', body: 'ok' }),
      truncated: false,
    },
  ])(
    'a 2xx with unreadable usage adds one unknown call: $name',
    async ({ responder, truncated }) => {
      const { reply, usage, session } = await callWith({ responder });

      expect(reply.truncated).toBe(truncated);
      expect(usage).toMatchObject({ modelCalls: 0, unknownCalls: 1 });
      expect(session.onUsage).toHaveBeenCalledTimes(1);
    },
  );

  it('a 2xx that carries usage adds one call and no unknown call', async () => {
    const { usage, session } = await callWith({
      responder: respondParts({
        parts: [frame({ event: startEvent({ model: OPUS_MODEL, usage: JSON_USAGE }) })],
      }),
    });

    expect(usage).toMatchObject({ modelCalls: 1, unknownCalls: 0, inputTokens: 7 });
    expect(session.onUsage).toHaveBeenCalledTimes(1);
  });
});
