import { Server } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createModelProxy } from '../../src/adapters/model/model-proxy.ts';
import {
  API_KEY_CREDENTIAL,
  LOOPBACK,
  OPENROUTER_CREDENTIAL,
  REAL_API_KEY,
  callProxy,
  loggerCapture,
  replyJson,
  startHarness,
  stopHarnesses,
} from '../support/model-proxy-fixtures.ts';

const UNKNOWN_STAND_IN = 'A'.repeat(43);
const WILDCARD_SPELLINGS = [
  '0.0.0.0',
  '::',
  '',
  '0:0:0:0:0:0:0:0',
  '::ffff:0.0.0.0',
  '[::]',
  '[0:0:0:0:0:0:0:0]',
  '0000:0000:0000:0000:0000:0000:0000:0000',
  '::0',
  '0::0',
  '::FFFF:0.0.0.0',
  '::ffff:0:0',
  '[::ffff:0.0.0.0]',
  ' 0.0.0.0 ',
];
const REFUSED_REQUESTS = [
  { method: 'GET', path: '/v1/messages' },
  { method: 'PUT', path: '/v1/messages' },
  { method: 'DELETE', path: '/v1/messages?beta=true' },
  { method: 'POST', path: '/v1/models' },
  { method: 'POST', path: '/api/hello' },
  { method: 'POST', path: '/v1/messages/' },
  { method: 'POST', path: '/v1/messages/batches' },
  { method: 'POST', path: '/v1/messages/../models' },
  { method: 'POST', path: '//evil.example/v1/messages' },
  { method: 'POST', path: '/v1/%6Dessages' },
];
const PATH_FRAGMENTS = ['/v1', 'models', 'hello', 'batches', 'evil.example', '%6D', 'beta'];

const junkInRightHeader = ({ kind }: { kind: 'api_key' | 'openrouter' }): Record<string, string> =>
  kind === 'api_key'
    ? { 'x-api-key': UNKNOWN_STAND_IN }
    : { authorization: `Bearer ${UNKNOWN_STAND_IN}` };

afterEach(stopHarnesses);

describe('model proxy credentials', () => {
  it('swaps the stand-in for the real key: upstream sees x-api-key=<real>, never the stand-in', async () => {
    const { fake, open } = await startHarness();
    const session = open();

    await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    const received = fake.requests[0];

    expect(received?.headers['x-api-key']).toBe(REAL_API_KEY);
    expect(JSON.stringify(received?.headers)).not.toContain(session.standIn);
    expect(received?.url).not.toContain(session.standIn);
  });

  it('401 and nothing forwarded for a missing or unknown stand-in', async () => {
    const { fake, open, logger } = await startHarness();
    const session = open();
    const cases: Record<string, string>[] = [
      {},
      { 'x-api-key': '' },
      { 'x-api-key': UNKNOWN_STAND_IN },
      { 'x-api-key': `${session.standIn}x` },
      { 'x-api-key': session.standIn.slice(0, -1) },
      { 'x-api-key': `${session.standIn},${session.standIn}` },
      { 'x-api-key': REAL_API_KEY },
    ];

    for (const headers of cases) {
      const reply = await callProxy({ baseUrl: session.baseUrl, headers });

      expect(reply.status, JSON.stringify(headers)).toBe(401);
      expect(replyJson({ reply })).toMatchObject({
        type: 'error',
        error: { type: 'authentication_error' },
      });
    }

    expect(fake.requests).toHaveLength(0);
    expect(logger.entries).toHaveLength(cases.length);
  });

  it('403 for a path or method outside the allowlist; the log line has no path', async () => {
    const { fake, open, logger } = await startHarness();
    const session = open();

    for (const { method, path } of REFUSED_REQUESTS) {
      const reply = await callProxy({
        baseUrl: session.baseUrl,
        method,
        path,
        headers: session.authHeaders,
      });

      expect(reply.status, `${method} ${path}`).toBe(403);
    }

    expect(fake.requests).toHaveLength(0);
    expect(logger.entries).toHaveLength(REFUSED_REQUESTS.length);

    for (const fragment of PATH_FRAGMENTS) {
      expect(logger.text()).not.toContain(fragment);
    }
  });

  it('HEAD /api/hello is refused with 403', async () => {
    const { fake, open } = await startHarness();
    const session = open();
    const input = { baseUrl: session.baseUrl, method: 'HEAD', path: '/api/hello', body: '' };

    expect((await callProxy({ ...input, headers: session.authHeaders })).status).toBe(403);
    expect((await callProxy(input)).status).toBe(403);
    expect(fake.requests).toHaveLength(0);
  });

  it('the stand-in in the wrong header gets 401 (x-api-key in openrouter mode; Bearer in api_key mode)', async () => {
    const modes = [
      {
        credential: API_KEY_CREDENTIAL,
        wrong: (standIn: string) => ({ authorization: `Bearer ${standIn}` }),
      },
      { credential: OPENROUTER_CREDENTIAL, wrong: (standIn: string) => ({ 'x-api-key': standIn }) },
    ];

    for (const { credential, wrong } of modes) {
      const { fake, open } = await startHarness({ credential });
      const session = open();
      const input = { baseUrl: session.baseUrl };

      const reply = await callProxy({ ...input, headers: wrong(session.standIn) });
      const mixed = await callProxy({
        ...input,
        headers: { ...wrong(session.standIn), ...junkInRightHeader({ kind: credential.kind }) },
      });

      expect([reply.status, mixed.status], credential.kind).toEqual([401, 401]);
      expect(fake.requests).toHaveLength(0);
      expect((await callProxy({ ...input, headers: session.authHeaders })).status).toBe(200);
    }
  });

  it('start rejects every spelling of a wildcard bindHost', async () => {
    // Refused before the socket opens: a late check would leave a window on every interface.
    const listen = vi.spyOn(Server.prototype, 'listen');

    try {
      for (const bindHost of WILDCARD_SPELLINGS) {
        const proxy = createModelProxy({
          credential: API_KEY_CREDENTIAL,
          bindHost,
          connectHost: LOOPBACK,
          upstreamUrl: 'http://127.0.0.1:9',
          logger: loggerCapture(),
        });

        try {
          await expect(proxy.start(), JSON.stringify(bindHost)).rejects.toThrow(/wildcard/i);
          expect(() => proxy.openSession({ runId: 1, onUsage: vi.fn(), onCall: vi.fn() })).toThrow(
            /not started/i,
          );
        } finally {
          await proxy.stop();
        }
      }

      expect(listen).not.toHaveBeenCalled();
    } finally {
      listen.mockRestore();
    }
  });
});
