import type { FastifyRequest } from 'fastify';

export const CROSS_SITE = 'cross-site';

// An Origin that is not a URL (the literal "null" of a sandboxed frame) has no host to match.
export const hostOfOrigin = ({ origin }: { origin: string }) => {
  try {
    return new URL(origin).host;
  } catch {
    return undefined;
  }
};

// True only for a request that names its own host as its Origin, as the dashboard's browser
// does. A missing or unparseable Origin never matches, even when the Host is missing too.
export const isFromOwnOrigin = ({ request }: { request: FastifyRequest }) => {
  const { origin, host, 'sec-fetch-site': fetchSite } = request.headers;

  if (origin === undefined || fetchSite === CROSS_SITE) {
    return false;
  }

  const originHost = hostOfOrigin({ origin });

  return originHost !== undefined && originHost === host?.toLowerCase();
};
