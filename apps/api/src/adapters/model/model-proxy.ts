import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { urlToHttpOptions } from 'node:url';

import { hostForUrl, isWildcardHost, normalizeHost } from './proxy-bind.ts';
import { MAX_REQUEST_BYTES, UPSTREAM_BY_KIND, UPSTREAM_TIMEOUT_MS } from './proxy-constants.ts';
import { forwardUpstream } from './proxy-forward.ts';
import { standInFrom, upstreamHeaders } from './proxy-headers.ts';
import { refuse } from './proxy-replies.ts';
import { matchRoute, readBody, type MatchedRoute } from './proxy-request.ts';
import { createProxySessions, sessionEnv } from './proxy-sessions.ts';
import type { CreateModelProxyInput, ModelProxy } from './proxy-types.ts';

export type { CreateModelProxyInput, ModelProxy, ProxyCredential } from './proxy-types.ts';

const TRAILING_SLASH = /\/+$/;
const WILDCARD_REFUSED = 'The model proxy will not bind a wildcard address';

// The proxy runs outside the agent's container. The container gets a stand-in credential and
// this server's address; the real credential never leaves this process.
export const createModelProxy = ({
  credential,
  bindHost,
  connectHost,
  port = 0,
  upstreamUrl = UPSTREAM_BY_KIND[credential.kind],
  logger,
  limits,
}: CreateModelProxyInput): ModelProxy => {
  const maxRequestBytes = limits?.maxRequestBytes ?? MAX_REQUEST_BYTES;
  const upstreamTimeoutMs = limits?.upstreamTimeoutMs ?? UPSTREAM_TIMEOUT_MS;
  const upstream = new URL(upstreamUrl);
  const upstreamOptions = urlToHttpOptions(upstream);
  const upstreamBasePath = upstream.pathname.replace(TRAILING_SLASH, '');
  const sessions = createProxySessions({ logger });
  let boundPort: number | undefined;

  const forward = async ({
    req,
    res,
    route,
    runId,
  }: {
    req: IncomingMessage;
    res: ServerResponse;
    route: MatchedRoute;
    runId: number;
  }): Promise<void> => {
    if (Number(req.headers['content-length']) > maxRequestBytes) {
      refuse({ res, logger, reason: 'too_large' });

      return;
    }

    const read = await readBody({ req, maxBytes: maxRequestBytes });

    if (read.kind === 'aborted') {
      return;
    }

    if (read.kind === 'too_large') {
      refuse({ res, logger, reason: 'too_large' });

      return;
    }

    const startedAt = new Date();

    await forwardUpstream({
      res,
      options: {
        ...upstreamOptions,
        method: req.method,
        path: `${upstreamBasePath}${route.path}${route.search}`,
        headers: upstreamHeaders({
          headers: req.headers,
          credential,
          bodyLength: read.body.length,
        }),
      },
      body: read.body,
      metered: route.metered,
      timeoutMs: upstreamTimeoutMs,
      logger,
      onCall: (call) => sessions.record({ runId, call, startedAt }),
    });
  };

  // The allowlist is checked before the credential, so what the proxy refuses never depends on
  // whether the caller holds a valid stand-in.
  const handle = async ({
    req,
    res,
  }: {
    req: IncomingMessage;
    res: ServerResponse;
  }): Promise<void> => {
    const route = matchRoute({ method: req.method, url: req.url });

    if (route === null) {
      refuse({ res, logger, reason: 'not_allowed' });

      return;
    }

    const presented = standInFrom({ headers: req.headers, kind: credential.kind });
    const runId = presented === null ? null : sessions.authenticate({ presented });

    if (runId === null) {
      refuse({ res, logger, reason: 'unauthorized' });

      return;
    }

    sessions.begin({ runId });

    try {
      await forward({ req, res, route, runId });
    } finally {
      sessions.end({ runId });
    }
  };

  const server = createServer((req, res) => {
    handle({ req, res }).catch(() => {
      logger.error({}, 'model proxy failed to handle a request');
      refuse({ res, logger, reason: 'upstream_unreachable' });
    });
  });

  const closeServer = (): Promise<void> =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });

  const listen = (): Promise<void> =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: normalizeHost({ host: bindHost }), port }, () => {
        server.off('error', reject);
        resolve();
      });
    });

  // A name such as `0` passes the check on the host but binds every interface, so the address
  // the server really got is checked too.
  const start = async (): Promise<void> => {
    if (isWildcardHost({ host: bindHost })) {
      throw new Error(WILDCARD_REFUSED);
    }

    await listen();

    const address = server.address();

    if (
      address === null ||
      typeof address === 'string' ||
      isWildcardHost({ host: address.address })
    ) {
      await closeServer();

      throw new Error(WILDCARD_REFUSED);
    }

    boundPort = address.port;
  };

  const openSession: ModelProxy['openSession'] = ({ runId, onUsage, onCall }) => {
    if (boundPort === undefined) {
      throw new Error('The model proxy is not started');
    }

    const standIn = sessions.open({ runId, onUsage, onCall });
    const baseUrl = `http://${hostForUrl({ host: connectHost })}:${boundPort}`;

    return {
      env: sessionEnv({ kind: credential.kind, standIn, baseUrl }),
      billing: 'api_key',
      standIn,
    };
  };

  const stop = async (): Promise<void> => {
    await sessions.closeAll();

    if (server.listening) {
      await closeServer();
    }

    boundPort = undefined;
  };

  return { start, openSession, closeSession: sessions.close, stop };
};
