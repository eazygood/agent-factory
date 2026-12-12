import { timingSafeEqual } from 'node:crypto';

import type { preValidationHookHandler } from 'fastify';

import { UnauthorizedError } from '../errors/unauthorized-error.ts';

const BEARER_PREFIX = 'Bearer ';
const REFUSAL_MESSAGE = 'Missing or invalid API token';

// A null token means the API was started without one: nothing can match, so the route stays closed.
export const verifyApiToken = ({
  header,
  token,
}: {
  header: string | undefined;
  token: string | null;
}): boolean => {
  if (token === null || header === undefined) {
    return false;
  }

  const expected = Buffer.from(`${BEARER_PREFIX}${token}`);
  const received = Buffer.from(header);

  // timingSafeEqual throws on unequal lengths, so a header of another length is rejected first.
  if (received.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(received, expected);
};

// Before schema validation, so an unauthenticated request learns nothing about the body schema.
export const requireApiToken =
  ({ token }: { token: string | null }): preValidationHookHandler =>
  (request, _reply, done) => {
    const authorized = verifyApiToken({ header: request.headers.authorization, token });

    done(authorized ? undefined : new UnauthorizedError({ message: REFUSAL_MESSAGE }));
  };
