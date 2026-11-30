import { ApiErrorBodySchema } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';

describe('error envelope', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ config: loadConfig({ env: {} }), logger: false });
  });

  afterAll(async () => {
    await app.close();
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
});
