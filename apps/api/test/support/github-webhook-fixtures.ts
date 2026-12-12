import { createHmac, randomUUID } from 'node:crypto';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { TEST_API_TOKEN } from './api-token.ts';

export const TEST_WEBHOOK_SECRET = 'test-webhook-secret-0123';
export const TEST_OWNER = 'factory-owner';
export const WEBHOOK_URL = '/api/github/webhooks';

export const WEBHOOK_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GITHUB_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
  FACTORY_GITHUB_OWNER: TEST_OWNER,
  FACTORY_API_TOKEN: TEST_API_TOKEN,
};

export const sign = ({ body, secret = TEST_WEBHOOK_SECRET }: { body: string; secret?: string }) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

// Serialises the payload once and signs those exact bytes, as GitHub does. A null header is
// left out of the request; undefined means the valid default.
export const deliver = ({
  app,
  event,
  payload,
  deliveryId = randomUUID(),
  signature,
}: {
  app: FastifyInstance;
  event: string | null;
  payload: unknown;
  deliveryId?: string | null;
  signature?: string | string[] | null;
}): Promise<LightMyRequestResponse> => {
  const body = JSON.stringify(payload);
  const signed = signature === undefined ? sign({ body }) : signature;

  return app.inject({
    method: 'POST',
    url: WEBHOOK_URL,
    headers: {
      'content-type': 'application/json',
      ...(event === null ? {} : { 'x-github-event': event }),
      ...(deliveryId === null ? {} : { 'x-github-delivery': deliveryId }),
      ...(signed === null ? {} : { 'x-hub-signature-256': signed }),
    },
    payload: body,
  });
};
