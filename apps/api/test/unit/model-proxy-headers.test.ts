import { afterEach, describe, expect, it } from 'vitest';

import { respondBytes, respondParts } from '../support/fake-anthropic.ts';
import { callProxy, startHarness, stopHarnesses } from '../support/model-proxy-fixtures.ts';

const IDENTIFYING_REQUEST_HEADERS = {
  cookie: 'session=container-cookie',
  forwarded: 'for=172.17.0.2;proto=http',
  via: '1.1 container-proxy',
  'x-real-ip': '172.17.0.2',
  'x-forwarded-for': '172.17.0.2',
  'x-forwarded-proto': 'http',
  'x-forwarded-host': 'host.docker.internal',
};
const KEPT_REQUEST_HEADERS = {
  'anthropic-version': '2023-06-01',
  'anthropic-beta': 'prompt-caching-2024-07-31',
  'content-type': 'application/json',
};
const ACCOUNT_RESPONSE_HEADERS = {
  'set-cookie': '__cf_bm=upstream-cookie; path=/',
  'anthropic-organization-id': 'org-canary-1234',
};
const RETRY_HEADERS = { 'retry-after': '17', 'request-id': 'req_01canary' };
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_OVERLOADED = 529;
const RATE_LIMIT_BODY =
  '{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}';
const OVERLOADED_EVENT =
  'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"busy"}}\n\n';

afterEach(stopHarnesses);

describe('model proxy headers', () => {
  it('drops what would identify the container or carry its cookies upstream, and keeps the rest', async () => {
    const { fake, open } = await startHarness();
    const session = open();

    await callProxy({
      baseUrl: session.baseUrl,
      headers: { ...session.authHeaders, ...IDENTIFYING_REQUEST_HEADERS, ...KEPT_REQUEST_HEADERS },
    });

    const received = fake.requests[0]?.headers ?? {};

    for (const name of Object.keys(IDENTIFYING_REQUEST_HEADERS)) {
      expect(received).not.toHaveProperty(name);
    }

    expect(received).toMatchObject(KEPT_REQUEST_HEADERS);
  });

  it.each([HTTP_TOO_MANY_REQUESTS, HTTP_OVERLOADED])(
    'passes a %i on with its status, body, retry-after and request-id, and no account headers',
    async (status) => {
      const { fake, open } = await startHarness();
      const session = open();

      fake.respondWith(
        respondBytes({
          status,
          headers: { ...RETRY_HEADERS, ...ACCOUNT_RESPONSE_HEADERS },
          body: RATE_LIMIT_BODY,
        }),
      );

      const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

      expect(reply.status).toBe(status);
      expect(reply.body.toString()).toBe(RATE_LIMIT_BODY);
      expect(reply.headers).toMatchObject(RETRY_HEADERS);
      expect(reply.headers).not.toHaveProperty('set-cookie');
      expect(reply.headers).not.toHaveProperty('anthropic-organization-id');
    },
  );

  it('passes an error event in a stream on unchanged, without the account headers', async () => {
    const { fake, open } = await startHarness();
    const session = open();

    fake.respondWith(
      respondParts({
        headers: { ...RETRY_HEADERS, ...ACCOUNT_RESPONSE_HEADERS },
        parts: [OVERLOADED_EVENT],
      }),
    );

    const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    expect(reply.body.toString()).toBe(OVERLOADED_EVENT);
    expect(reply.headers).toMatchObject(RETRY_HEADERS);
    expect(reply.headers).not.toHaveProperty('set-cookie');
    expect(reply.headers).not.toHaveProperty('anthropic-organization-id');
  });
});
