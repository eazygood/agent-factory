import { connect } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createModelProxy } from '../../src/adapters/model/model-proxy.ts';
import {
  ANTHROPIC_UPSTREAM,
  OPENROUTER_UPSTREAM,
  UPSTREAM_BY_KIND,
} from '../../src/adapters/model/proxy-constants.ts';
import { addCall, EMPTY_USAGE, type ModelUsage } from '../../src/entities/model-usage.ts';
import { respondBytes, respondParts } from '../support/fake-anthropic.ts';
import {
  API_KEY_CREDENTIAL,
  LOOPBACK,
  OPENROUTER_CREDENTIAL,
  REAL_API_KEY,
  REAL_OPENROUTER_KEY,
  callProxy,
  loggerCapture,
  startHarness,
  stopHarnesses,
} from '../support/model-proxy-fixtures.ts';
import { CALL_1_STREAM, CALL_1_USAGE, OPUS_MODEL, jsonBody } from './usage-meter-fixtures.ts';

const STAND_IN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const ORPHAN_RUN = 99;

afterEach(stopHarnesses);

describe('model proxy sessions', () => {
  it('two sessions: each stand-in counts only to its own run; a closed stand-in gets 401', async () => {
    const { fake, open, proxy } = await startHarness();
    const one = open({ runId: 1 });
    const two = open({ runId: 2 });

    fake.respondWith(respondParts({ parts: [CALL_1_STREAM] }));
    await callProxy({ baseUrl: one.baseUrl, headers: one.authHeaders });
    await callProxy({ baseUrl: two.baseUrl, headers: two.authHeaders });
    await callProxy({ baseUrl: two.baseUrl, headers: two.authHeaders });

    expect(one.onUsage).toHaveBeenCalledTimes(1);
    expect(two.onUsage).toHaveBeenCalledTimes(2);

    const closed = await proxy.closeSession({ runId: 1 });
    const refused = await callProxy({ baseUrl: one.baseUrl, headers: one.authHeaders });
    const stillOpen = await callProxy({ baseUrl: two.baseUrl, headers: two.authHeaders });

    expect(closed).toEqual(addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE }));
    expect(refused.status).toBe(401);
    expect(stillOpen.status).toBe(200);
    expect(fake.requests).toHaveLength(4);
    expect((await proxy.closeSession({ runId: 2 })).modelCalls).toBe(3);
    expect(one.onUsage).toHaveBeenCalledTimes(1);
  });

  it('opens a session with a fresh 256-bit stand-in and the env the container needs', async () => {
    const { open, proxy } = await startHarness();
    const one = open({ runId: 1 });
    const two = open({ runId: 2 });
    const port = new URL(one.baseUrl).port;

    expect(one.standIn).toMatch(STAND_IN_PATTERN);
    expect(two.standIn).not.toBe(one.standIn);
    expect(one.billing).toBe('api_key');
    expect(one.env).toEqual({
      ANTHROPIC_BASE_URL: `http://${LOOPBACK}:${port}`,
      ANTHROPIC_API_KEY: one.standIn,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_TELEMETRY: '1',
    });
    expect(JSON.stringify(one.env)).not.toContain(REAL_API_KEY);
    expect(() => proxy.openSession({ runId: 1, onUsage: vi.fn(), onCall: vi.fn() })).toThrow(
      /already open/i,
    );
    await expect(proxy.closeSession({ runId: ORPHAN_RUN })).rejects.toThrow(/no open session/i);
  });

  it('openrouter mode: upstream path is /api/v1/messages, Authorization Bearer <real>, no x-api-key', async () => {
    const { fake, open } = await startHarness({
      credential: OPENROUTER_CREDENTIAL,
      upstreamPath: '/api',
    });
    const session = open();

    fake.respondWith(
      respondBytes({ body: jsonBody({ model: OPUS_MODEL, usage: { input_tokens: 1 } }) }),
    );

    const reply = await callProxy({
      baseUrl: session.baseUrl,
      path: '/v1/messages?beta=true',
      headers: { ...session.authHeaders, 'x-api-key': 'client-supplied' },
    });
    const received = fake.requests[0];

    expect(reply.status).toBe(200);
    expect(received?.url).toBe('/api/v1/messages?beta=true');
    expect(received?.headers.authorization).toBe(`Bearer ${REAL_OPENROUTER_KEY}`);
    expect(received?.headers['x-api-key']).toBeUndefined();
    expect(session.billing).toBe('api_key');
    expect(session.env).toMatchObject({
      ANTHROPIC_AUTH_TOKEN: session.standIn,
      ANTHROPIC_API_KEY: '',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_TELEMETRY: '1',
    });
    expect(JSON.stringify(session.env)).not.toContain(REAL_OPENROUTER_KEY);
  });

  it('refuses to open a session before the proxy is started', () => {
    const proxy = createModelProxy({
      credential: API_KEY_CREDENTIAL,
      bindHost: LOOPBACK,
      connectHost: LOOPBACK,
      logger: loggerCapture(),
    });

    expect(() => proxy.openSession({ runId: 1, onUsage: vi.fn(), onCall: vi.fn() })).toThrow(
      /not started/i,
    );
  });

  it('puts connectHost, bracketed when it is an IPv6 address, into ANTHROPIC_BASE_URL', async () => {
    for (const [connectHost, expected] of [
      ['host.docker.internal', 'host.docker.internal'],
      ['::1', '[::1]'],
    ] as const) {
      const proxy = createModelProxy({
        credential: API_KEY_CREDENTIAL,
        bindHost: LOOPBACK,
        connectHost,
        logger: loggerCapture(),
      });

      await proxy.start();

      const { env } = proxy.openSession({ runId: 1, onUsage: vi.fn(), onCall: vi.fn() });

      expect(env.ANTHROPIC_BASE_URL).toMatch(
        new RegExp(`^http://${expected.replace(/[[\]]/g, '\\$&')}:\\d+$`),
      );
      await proxy.stop();
    }
  });

  it('picks the upstream from the credential kind, never from the caller', () => {
    expect(UPSTREAM_BY_KIND).toEqual({
      api_key: ANTHROPIC_UPSTREAM,
      openrouter: OPENROUTER_UPSTREAM,
    });
    expect(ANTHROPIC_UPSTREAM).toBe('https://api.anthropic.com');
    expect(OPENROUTER_UPSTREAM).toBe('https://openrouter.ai/api');
  });

  it('a usage callback that throws neither fails the reply nor the close', async () => {
    const { fake, open, proxy, logger } = await startHarness();
    const onUsage = vi.fn<(usage: ModelUsage) => void>(() => {
      throw new Error('sink failed: secret-sink-text');
    });
    const session = open({ onUsage });

    fake.respondWith(respondParts({ parts: [CALL_1_STREAM] }));

    const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    const usage = await proxy.closeSession({ runId: session.runId });

    expect(reply.body.toString()).toBe(CALL_1_STREAM);
    expect(usage.modelCalls).toBe(1);
    expect(logger.text()).not.toContain('secret-sink-text');
  });

  it('stop closes open sessions and the listening port, and is safe to repeat', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const { hostname, port } = new URL(session.baseUrl);

    fake.respondWith(respondParts({ parts: [CALL_1_STREAM] }));
    await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    await proxy.stop();
    await proxy.stop();

    const refused = await new Promise<string>((resolve) => {
      const socket = connect({ host: hostname, port: Number(port) });

      socket.once('connect', () => {
        socket.destroy();
        resolve('connected');
      });
      socket.once('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? 'error'));
    });

    expect(refused).toBe('ECONNREFUSED');
    expect(session.onUsage).toHaveBeenCalledTimes(1);
  });
});
