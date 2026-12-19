import { afterEach, describe, expect, it } from 'vitest';

import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { respondBytes, respondNothing } from '../support/fake-anthropic.ts';
import {
  callProxy,
  MESSAGES_PATH,
  REAL_API_KEY,
  REQUEST_BODY,
  startHarness,
  stopHarnesses,
} from '../support/model-proxy-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';
import { OPUS_MODEL, jsonBody } from './usage-meter-fixtures.ts';

const WAIT = { timeoutMs: 2_000, intervalMs: 10 };
const MAX_BYTES = 64;
const TIMEOUT_MS = 150;
const SMALL_USAGE = { input_tokens: 5, output_tokens: 1 };

afterEach(stopHarnesses);

// A message request of exactly this many bytes, padded in a field the upstream would ignore.
const bodyOfBytes = ({ bytes }: { bytes: number }): string => {
  const unpadded = JSON.stringify({ model: OPUS_MODEL, max_tokens: 1_024, pad: '' });

  return JSON.stringify({
    model: OPUS_MODEL,
    max_tokens: 1_024,
    pad: 'x'.repeat(bytes - unpadded.length),
  });
};

describe('model proxy limits and request shaping', () => {
  it('413 above MAX_REQUEST_BYTES; 504 when upstream exceeds the timeout', async () => {
    const sizes = await startHarness({ limits: { maxRequestBytes: MAX_BYTES } });
    const sized = sizes.open();
    const fits = bodyOfBytes({ bytes: MAX_BYTES });
    const call = (body: string | string[]) =>
      callProxy({ baseUrl: sized.baseUrl, headers: sized.authHeaders, body });

    sizes.fake.respondWith(
      respondBytes({ body: jsonBody({ model: OPUS_MODEL, usage: SMALL_USAGE }) }),
    );

    expect((await call(fits)).status).toBe(200);
    expect((await call(`${fits}x`)).status).toBe(413);
    expect((await call([fits.slice(0, 40), fits.slice(0, 40)])).status).toBe(413);
    expect(sizes.fake.requests).toHaveLength(1);

    const slow = await startHarness({ limits: { upstreamTimeoutMs: TIMEOUT_MS } });
    const session = slow.open();

    slow.fake.respondWith(respondNothing);

    const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    expect(reply.status).toBe(504);
    await waitFor({
      check: () => Promise.resolve(slow.fake.requests[0]?.closedEarly === true),
      ...WAIT,
    });
    expect((await slow.proxy.closeSession({ runId: session.runId })).usage).toEqual(EMPTY_USAGE);
    expect(session.onUsage).not.toHaveBeenCalled();
  });

  it('count_tokens is forwarded but not metered', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const path = '/v1/messages/count_tokens?beta=true';

    fake.respondWith(respondBytes({ body: '{"input_tokens":42}' }));

    const reply = await callProxy({ baseUrl: session.baseUrl, path, headers: session.authHeaders });

    expect(reply.body.toString()).toBe('{"input_tokens":42}');
    expect(fake.requests[0]?.url).toBe(path);
    expect((await proxy.closeSession({ runId: session.runId })).usage).toEqual(EMPTY_USAGE);
    expect(session.onUsage).not.toHaveBeenCalled();
  });

  it('forwards every anthropic-* header unchanged; drops x-api-key and authorization from the client', async () => {
    const { fake, open } = await startHarness();
    const session = open();
    const kept = {
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'claude-code-20250219,interleaved-thinking-2025-05-14',
      'anthropic-dangerous-direct-browser-access': 'true',
      'x-app': 'cli',
      'user-agent': 'claude-cli/9.9.9',
      'content-type': 'application/json',
    };

    await callProxy({
      baseUrl: session.baseUrl,
      headers: {
        ...kept,
        ...session.authHeaders,
        authorization: 'Bearer client-supplied-secret',
        'proxy-authorization': 'Basic Zm9vOmJhcg==',
        connection: 'keep-alive, x-hop',
        'x-hop': 'private',
        te: 'trailers',
      },
    });

    const received = fake.requests[0]?.headers ?? {};

    expect(received).toMatchObject(kept);
    expect(received['x-api-key']).toBe(REAL_API_KEY);
    expect(received.authorization).toBeUndefined();
    expect(received['proxy-authorization']).toBeUndefined();
    expect(received['x-hop']).toBeUndefined();
    expect(received.te).toBeUndefined();
    expect(received.host).toBe(new URL(fake.url).host);
    expect(received['content-length']).toBe(String(Buffer.byteLength(REQUEST_BODY)));
  });

  it('upstream sees accept-encoding identity whatever the client sent', async () => {
    const { fake, open } = await startHarness();
    const session = open();
    const sent = ['gzip, deflate, br, zstd', 'identity;q=0', undefined];

    fake.respondWith(respondBytes({ body: jsonBody({ model: OPUS_MODEL, usage: SMALL_USAGE }) }));

    for (const value of sent) {
      const encoding: Record<string, string> =
        value === undefined ? {} : { 'accept-encoding': value };

      await callProxy({
        baseUrl: session.baseUrl,
        path: MESSAGES_PATH,
        headers: { ...session.authHeaders, ...encoding },
      });
    }

    expect(fake.requests.map((request) => request.headers['accept-encoding'])).toEqual([
      'identity',
      'identity',
      'identity',
    ]);
  });
});
