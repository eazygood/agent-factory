import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { errorHandler } from '../../src/routes/error-handlers/error-handler.ts';
import { requireSameOriginOrApiToken } from '../../src/routes/same-origin-or-token.ts';
import { TEST_API_TOKEN, WRONG_API_TOKEN, bearer } from '../support/api-token.ts';

const HOST = 'localhost:5173';
const ORIGIN = `http://${HOST}`;
const OTHER_ORIGIN = 'http://localhost:3000';

// The hook alone, without the global guards, so each refusal is its own doing.
describe('requireSameOriginOrApiToken', () => {
  const buildApp = ({ token }: { token: string | null }) => {
    const app = Fastify();

    app.setErrorHandler(errorHandler);
    app.post('/retry', { preValidation: requireSameOriginOrApiToken({ token }) }, () => ({
      ok: true,
    }));

    return app;
  };
  let withToken: FastifyInstance;
  let withoutToken: FastifyInstance;
  const post = ({ app, headers }: { app: FastifyInstance; headers: Record<string, string> }) =>
    app.inject({ method: 'POST', url: '/retry', headers: { host: HOST, ...headers } });

  beforeAll(() => {
    withToken = buildApp({ token: TEST_API_TOKEN });
    withoutToken = buildApp({ token: null });
  });

  afterAll(async () => {
    await Promise.all([withToken.close(), withoutToken.close()]);
  });

  it.each([
    ['the API token alone', { authorization: bearer({ token: TEST_API_TOKEN }) }],
    ['an Origin of its own host alone', { origin: ORIGIN }],
    [
      'an Origin of its own host with same-origin Fetch Metadata',
      {
        origin: ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
    ],
    [
      'an Origin of its own host with a wrong token',
      {
        origin: ORIGIN,
        authorization: bearer({ token: WRONG_API_TOKEN }),
      },
    ],
    [
      'the API token with a foreign Origin',
      {
        origin: 'https://evil.example',
        authorization: bearer({ token: TEST_API_TOKEN }),
      },
    ],
  ])('lets through %s', async (_name, headers) => {
    expect((await post({ app: withToken, headers })).statusCode).toBe(200);
  });

  it.each([
    ['no headers at all', {}],
    ['a wrong token', { authorization: bearer({ token: WRONG_API_TOKEN }) }],
    ['an Origin of another host', { origin: 'https://evil.example' }],
    ['an Origin of the same host on another port', { origin: OTHER_ORIGIN }],
    ['the literal null Origin of a sandboxed frame', { origin: 'null' }],
    ['an Origin that is not a URL', { origin: 'not a url' }],
    ['an empty Origin', { origin: '' }],
    [
      'an Origin of its own host marked cross-site by Fetch Metadata',
      {
        origin: ORIGIN,
        'sec-fetch-site': 'cross-site',
      },
    ],
  ])('answers 401 with the fixed message for %s', async (_name, headers) => {
    const response = await post({ app: withToken, headers });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: 'unauthorized', message: 'Missing or invalid API token' },
    });
  });

  it.each([
    ['the word null as the token', { authorization: 'Bearer null' }],
    ['an empty token', { authorization: 'Bearer ' }],
    ['an Origin that is not a URL', { origin: 'null' }],
  ])(
    'lets nothing through but its own Origin when no token is configured: %s',
    async (_name, headers) => {
      expect((await post({ app: withoutToken, headers })).statusCode).toBe(401);
    },
  );

  it('lets its own Origin through when no token is configured', async () => {
    expect((await post({ app: withoutToken, headers: { origin: ORIGIN } })).statusCode).toBe(200);
  });
});
