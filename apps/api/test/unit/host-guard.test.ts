import { ApiErrorBodySchema } from '@agent-factory/contracts';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';
import { hostGuardPlugin } from '../../src/plugins/index.ts';
import { errorHandler } from '../../src/routes/error-handlers/error-handler.ts';
import { WEBHOOK_ENV, WEBHOOK_URL } from '../support/github-webhook-fixtures.ts';

const EVIL_HOST = 'evil.example:3000';
const JSON_HEADERS = { 'content-type': 'application/json' };

describe('host guard', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ config: loadConfig({ env: {} }), logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  it('refuses a read from another host with the invalid_request envelope', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { host: EVIL_HOST },
    });

    expect(response.statusCode).toBe(403);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('refuses a write from another host before the route sees it', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/intake/issues',
      headers: { host: EVIL_HOST, ...JSON_HEADERS },
      payload: {},
    });

    expect(response.statusCode).toBe(403);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('refuses an unknown route from another host instead of answering 404', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/nope',
      headers: { host: EVIL_HOST },
    });

    expect(response.statusCode).toBe(403);
  });

  it.each(['localhost:5173', '127.0.0.1:3000', '[::1]:3000', 'localhost', 'LocalHost:3000'])(
    'lets the loopback host %s through',
    async (host) => {
      const response = await app.inject({ method: 'GET', url: '/api/health', headers: { host } });

      expect(response.statusCode).toBe(200);
    },
  );

  it.each([
    ['a lookalike subdomain', 'localhost.evil.example:3000'],
    ['an address prefix', '127.0.0.1.evil.example:3000'],
    ['a suffix match', 'evil-localhost:3000'],
    ['the wildcard address', '0.0.0.0:3000'],
    ['another loopback address', '127.0.0.2:3000'],
    ['a LAN address', '192.168.1.10:3000'],
    ['userinfo that hides the real host', 'localhost@evil.example:3000'],
    ['a value that is not a host', 'not a host'],
    ['an empty-hostname port', ':3000'],
  ])('refuses %s', async (_name, host) => {
    const response = await app.inject({ method: 'GET', url: '/api/health', headers: { host } });

    expect(response.statusCode).toBe(403);
  });

  it('refuses a request that carries no Host header', async () => {
    const bare = Fastify({ logger: false });

    // light-my-request always fills Host in, so the header is stripped just ahead of the guard.
    bare.addHook('onRequest', (request, _reply, done) => {
      delete request.headers.host;
      done();
    });
    await bare.register(hostGuardPlugin);
    bare.setErrorHandler(errorHandler);
    bare.get('/ping', () => ({ ok: true }));

    const response = await bare.inject({ method: 'GET', url: '/ping' });

    expect(response.statusCode).toBe(403);
    await bare.close();
  });

  it('guards the webhook route too, before its signature check', async () => {
    const webhookApp = await buildApp({ config: loadConfig({ env: WEBHOOK_ENV }), logger: false });
    const response = await webhookApp.inject({
      method: 'POST',
      url: WEBHOOK_URL,
      headers: { host: EVIL_HOST, ...JSON_HEADERS },
      payload: '{}',
    });

    await webhookApp.close();

    expect(response.statusCode).toBe(403);
  });
});
