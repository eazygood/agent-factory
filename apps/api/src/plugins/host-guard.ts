import fp from 'fastify-plugin';

import { CrossSiteRequestError } from '../errors/cross-site-request-error.ts';

// URL keeps the brackets of an IPv6 literal in `hostname`.
const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
const REFUSAL_MESSAGE = 'Host not allowed: use localhost, 127.0.0.1 or [::1]';

// A Host that is not a valid authority has no hostname to match.
const hostnameOf = ({ host }: { host: string | undefined }) => {
  if (host === undefined) {
    return undefined;
  }

  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return undefined;
  }
};

// DNS rebinding: a page on evil.example can point that name at 127.0.0.1 and then read this API
// as "same origin". The browser still sends the attacker's name as Host, so only loopback names pass.
export const hostGuardPlugin = fp((app) => {
  app.addHook('onRequest', (request, _reply, done) => {
    const hostname = hostnameOf({ host: request.headers.host });
    const allowed = hostname !== undefined && ALLOWED_HOSTNAMES.has(hostname);

    // Reuses the cross-site refusal: same 403 and envelope, and a browser is the only client
    // that can trigger it.
    done(allowed ? undefined : new CrossSiteRequestError({ message: REFUSAL_MESSAGE }));
  });

  return Promise.resolve();
});
