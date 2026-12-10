import { ApiErrorBodySchema } from '@agent-factory/contracts';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';
import { AppError } from '../../src/errors/app-error.ts';
import { errorHandler } from '../../src/routes/error-handlers/error-handler.ts';
import {
  TEST_WEBHOOK_SECRET,
  WEBHOOK_ENV,
  WEBHOOK_URL,
  deliver,
} from '../support/github-webhook-fixtures.ts';

describe('app', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ config: loadConfig({ env: {} }), logger: false });
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers health', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('answers an unknown route with the not_found envelope', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/nope' });

    expect(response.statusCode).toBe(404);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('not_found');
  });

  it('sends security headers', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/health' });

    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('refuses a cross-site write with the invalid_request envelope', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/nope',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      payload: {},
    });

    expect(response.statusCode).toBe(403);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('answers a 5xx AppError with the generic internal envelope', async () => {
    const bare = Fastify({ logger: false });

    bare.setErrorHandler(errorHandler);
    bare.get('/fail', () => {
      throw new AppError({ code: 'internal', message: 'secret detail', statusCode: 503 });
    });

    const response = await bare.inject({ method: 'GET', url: '/fail' });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: { code: 'internal', message: 'Internal server error' },
    });
  });

  it('logs no request lines for GET polls', async () => {
    const lines: string[] = [];
    const quietApp = await buildApp({
      config: loadConfig({ env: {} }),
      logger: { level: 'info', stream: { write: (line: string) => lines.push(line) } },
    });

    await quietApp.inject({ method: 'GET', url: '/api/health' });
    await quietApp.close();

    expect(lines.join('')).not.toContain('incoming request');
  });
});

describe('github webhook route registration', () => {
  const hasWebhookRoute = (app: FastifyInstance) =>
    app.hasRoute({ method: 'POST', url: WEBHOOK_URL });

  it('is absent without github settings', async () => {
    const app = await buildApp({ config: loadConfig({ env: {} }), logger: false });

    expect(hasWebhookRoute(app)).toBe(false);
    await app.close();
  });

  it('is present with github settings', async () => {
    const app = await buildApp({ config: loadConfig({ env: WEBHOOK_ENV }), logger: false });

    expect(hasWebhookRoute(app)).toBe(true);
    await app.close();
  });

  it('logs the delivery id, and no secret, signature or body, when it refuses a signature', async () => {
    const lines: string[] = [];
    const app = await buildApp({
      config: loadConfig({ env: WEBHOOK_ENV }),
      logger: { level: 'info', stream: { write: (line: string) => lines.push(line) } },
    });
    const signature = `sha256=${'0'.repeat(64)}`;

    const response = await deliver({
      app,
      event: 'ping',
      payload: { zen: 'body-marker-text' },
      deliveryId: 'refused-delivery-1',
      signature,
    });

    await app.close();

    const logged = lines.join('');

    expect(response.statusCode).toBe(401);
    expect(logged).toContain('"deliveryId":"refused-delivery-1"');
    expect(logged).not.toContain(TEST_WEBHOOK_SECRET);
    expect(logged).not.toContain(signature);
    expect(logged).not.toContain('body-marker-text');
  });
});
