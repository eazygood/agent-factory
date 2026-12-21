import type { FastifyInstance } from 'fastify';

import { GITHUB_WEBHOOK_BODY_LIMIT_BYTES } from '../app-limits.ts';
import type { AppConfig } from '../config/index.ts';
import type { WebhookOutcome } from '../entities/github-webhook.ts';
import { UnauthorizedError } from '../errors/unauthorized-error.ts';
import * as githubWebhookMediator from '../mediators/github-webhook-mediator.ts';
import { verifyGithubSignature } from './github-signature.ts';
import {
  GithubWebhookHeadersSchema,
  parseGithubWebhook,
  type GithubWebhookHeaders,
} from './schemas/github-webhook.ts';

const HTTP_OK = 200;
const HTTP_ACCEPTED = 202;
const SIGNATURE_HEADER = 'x-hub-signature-256';
const DELIVERY_HEADER = 'x-github-delivery';
// The width of the deliveries.delivery_id column: the longest id a valid request can carry.
const LOGGED_DELIVERY_ID_MAX_LENGTH = 64;

const RESPONSES_BY_OUTCOME: Record<WebhookOutcome, { statusCode: number; body: object }> = {
  duplicate: { statusCode: HTTP_OK, body: { duplicate: true } },
  handled: { statusCode: HTTP_ACCEPTED, body: { status: 'accepted' } },
  ignored: { statusCode: HTTP_OK, body: { status: 'ignored' } },
};

// Node joins a repeated header into one string, which fails the HMAC; the array form is only
// typed, never expected. Anything that is not a single string is not a signature.
const asSingleString = (value: string | string[] | undefined) =>
  typeof value === 'string' ? value : undefined;

// The signature is computed over the exact bytes GitHub sent, so this plugin keeps the body
// as a Buffer. It is encapsulated: the other routes keep the JSON parser and the global limit.
export const githubWebhookPlugin = (
  app: FastifyInstance,
  { github }: { github: NonNullable<AppConfig['github']> },
) => {
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  // Before schema validation, so an unsigned request is a 401 whatever its headers say.
  app.addHook('preValidation', (request, _reply, done) => {
    const { body, headers } = request;
    const isSigned =
      Buffer.isBuffer(body) &&
      verifyGithubSignature({
        secret: github.webhookSecret,
        rawBody: body,
        signatureHeader: asSingleString(headers[SIGNATURE_HEADER]),
      });

    if (isSigned) {
      return done();
    }

    // Untrusted until it is signed, so it is cut; never the body, the signature or the secret.
    const deliveryId = asSingleString(headers[DELIVERY_HEADER])?.slice(
      0,
      LOGGED_DELIVERY_ID_MAX_LENGTH,
    );

    request.log.warn({ deliveryId }, 'Webhook signature refused');
    done(new UnauthorizedError({ message: 'Invalid webhook signature' }));
  });

  app.post<{ Body: Buffer; Headers: GithubWebhookHeaders }>(
    '/github/webhooks',
    { bodyLimit: GITHUB_WEBHOOK_BODY_LIMIT_BYTES, schema: { headers: GithubWebhookHeadersSchema } },
    async (request, reply) => {
      const { 'x-github-event': event, 'x-github-delivery': deliveryId } = request.headers;
      const { action, webhook } = parseGithubWebhook({ event, rawBody: request.body });
      const outcome = await githubWebhookMediator.receiveDelivery({
        db: app.db,
        log: request.log,
        owner: github.owner,
        appBotLogin: github.appBotLogin,
        delivery: { deliveryId, event, action },
        webhook,
      });
      const { statusCode, body } = RESPONSES_BY_OUTCOME[outcome];

      return reply.status(statusCode).send(body);
    },
  );

  return Promise.resolve();
};
