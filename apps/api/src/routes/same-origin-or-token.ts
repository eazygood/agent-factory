import type { preValidationHookHandler } from 'fastify';

import { isFromOwnOrigin } from '../plugins/request-origin.ts';
import type { AppConfig } from '../config/index.ts';
import { UnauthorizedError } from '../errors/unauthorized-error.ts';
import { verifyApiToken } from './api-token.ts';

const REFUSAL_MESSAGE = 'Missing or invalid API token';

// Lets the dashboard's browser, which holds no token, and a script with the token through. Either
// proof is enough on its own: a wrong token next to the dashboard's own Origin is ignored, since
// that Origin is something another site's page cannot send. Before schema validation, so a
// request with neither learns nothing about the params.
export const requireSameOriginOrApiToken =
  ({ token }: { token: AppConfig['apiToken'] }): preValidationHookHandler =>
  (request, _reply, done) => {
    const authorized =
      verifyApiToken({ header: request.headers.authorization, token }) ||
      isFromOwnOrigin({ request });

    done(authorized ? undefined : new UnauthorizedError({ message: REFUSAL_MESSAGE }));
  };
