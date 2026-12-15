import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DESTROY_CONNECTION,
  respondBytes,
  respondNothing,
  respondParts,
} from '../support/fake-anthropic.ts';
import {
  REAL_API_KEY,
  callProxy,
  loggerCapture,
  startHarness,
  stopHarnesses,
} from '../support/model-proxy-fixtures.ts';
import { OPUS_MODEL, deltaEvent, jsonBody, startEvent, stream } from './usage-meter-fixtures.ts';

const MIN_LOGGED_ENTRIES = 7;

afterEach(stopHarnesses);

describe('model proxy logging', () => {
  it('the capture shows an Error with its message, stack and cause, so a logged err cannot hide a secret', () => {
    const logger = loggerCapture();
    const err = new Error('ERR-CANARY-message', { cause: new Error('ERR-CANARY-cause') });

    logger.warn({ err }, 'a failure');

    expect(logger.text()).toContain('ERR-CANARY-message');
    expect(logger.text()).toContain('ERR-CANARY-cause');
    expect(logger.text()).toContain('logging.test.ts');
  });

  it('never logs a body, a header value, the key or the stand-in', async () => {
    const canaries = {
      body: 'BODY-CANARY-text',
      header: 'HEADER-CANARY-value',
      reply: 'REPLY-CANARY-text',
      query: 'QUERY-CANARY',
      sink: 'SINK-CANARY-error',
    };
    const { fake, open, logger } = await startHarness({
      limits: { maxRequestBytes: 4_096, upstreamTimeoutMs: 300 },
    });
    const onUsage = vi.fn((): void => {
      throw new Error(canaries.sink);
    });
    const session = open({ onUsage });
    const send = ({
      body = canaries.body,
      path = `/v1/messages?c=${canaries.query}`,
      headers = {},
    } = {}) =>
      callProxy({
        baseUrl: session.baseUrl,
        path,
        body,
        headers: { ...session.authHeaders, 'x-canary': canaries.header, ...headers },
      });
    const sse = stream({
      events: [
        startEvent({ model: OPUS_MODEL, usage: { input_tokens: 1, output_tokens: 1 } }),
        { type: 'content_block_delta', delta: { type: 'text_delta', text: canaries.reply } },
        deltaEvent({ usage: { input_tokens: 1, output_tokens: 2 } }),
      ],
    });

    fake.respondWith(respondParts({ parts: [sse] }));
    await send();
    await send({ headers: { 'x-api-key': `${canaries.header}-bad` } });
    await send({ path: `/v1/models?c=${canaries.query}` });
    await send({ body: canaries.body.repeat(500) });
    fake.respondWith(respondBytes({ body: jsonBody({ model: OPUS_MODEL }) }));
    await send();
    fake.respondWith(respondParts({ parts: [canaries.reply, DESTROY_CONNECTION] }));
    await send();
    fake.respondWith(respondNothing);
    await send();
    await fake.stop();
    await send();

    expect(logger.entries.length).toBeGreaterThanOrEqual(MIN_LOGGED_ENTRIES);

    const logged = logger.text();
    const secrets = [REAL_API_KEY, session.standIn, ...Object.values(canaries), '/v1/messages'];

    for (const secret of secrets) {
      expect(logged).not.toContain(secret);
    }
  });

  it('keeps a credential that cannot be sent out of every log line and reply', async () => {
    const credential = {
      kind: 'api_key' as const,
      value: 'bad-credential-canary\r\nx-injected: 1',
    };
    const { open, logger } = await startHarness({ credential });
    const session = open();
    const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    expect(reply.status).toBe(502);
    expect(`${logger.text()}${reply.body.toString()}`).not.toContain('bad-credential-canary');
  });
});
