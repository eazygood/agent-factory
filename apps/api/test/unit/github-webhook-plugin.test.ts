import { ApiErrorBodySchema } from '@agent-factory/contracts';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { API_PREFIX } from '../../src/api-prefix.ts';
import { zodValidatorCompiler } from '../../src/plugins/index.ts';
import { errorHandler } from '../../src/routes/error-handlers/error-handler.ts';
import { githubWebhookPlugin } from '../../src/routes/github-webhook-routes.ts';
import {
  TEST_OWNER,
  TEST_WEBHOOK_SECRET,
  WEBHOOK_URL,
  sign,
} from '../support/github-webhook-fixtures.ts';

const SIGNATURE_HEADER = 'x-hub-signature-256';
const BODY = JSON.stringify({ zen: 'Keep it logically awesome.' });

// A bare app with no database: every request here is refused before the handler runs.
const buildBareApp = async ({
  beforeVerification,
}: {
  beforeVerification?: (headers: Record<string, string | string[] | undefined>) => void;
} = {}): Promise<FastifyInstance> => {
  const app = Fastify({ logger: false });

  app.setValidatorCompiler(zodValidatorCompiler);
  app.setErrorHandler(errorHandler);
  if (beforeVerification) {
    app.addHook('onRequest', (request, _reply, done) => {
      beforeVerification(request.headers);
      done();
    });
  }
  await app.register(githubWebhookPlugin, {
    github: { webhookSecret: TEST_WEBHOOK_SECRET, owner: TEST_OWNER, appBotLogin: null },
    prefix: API_PREFIX,
  });

  return app;
};

describe('github webhook plugin signature header', () => {
  let app: FastifyInstance;

  afterEach(() => app.close());

  it('answers 401, not a thrown error, when the header arrives as an array', async () => {
    const signature = sign({ body: BODY });

    app = await buildBareApp({
      beforeVerification: (headers) => {
        headers[SIGNATURE_HEADER] = [signature, signature];
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: WEBHOOK_URL,
      headers: { 'content-type': 'application/json' },
      payload: BODY,
    });

    expect(response.statusCode).toBe(401);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('unauthorized');
  });

  it('answers 401 when the request has no body at all', async () => {
    app = await buildBareApp();

    const response = await app.inject({
      method: 'POST',
      url: WEBHOOK_URL,
      headers: { [SIGNATURE_HEADER]: sign({ body: '' }) },
    });

    expect(response.statusCode).toBe(401);
  });
});
