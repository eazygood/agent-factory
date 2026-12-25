import { createServer } from 'node:http';
import { urlToHttpOptions } from 'node:url';

import { hostForUrl, isWildcardHost, normalizeHost } from './proxy-bind.ts';
import { MAX_REQUEST_BYTES, UPSTREAM_BY_KIND, UPSTREAM_TIMEOUT_MS } from './proxy-constants.ts';
import { sessionEnv } from './proxy-env.ts';
import { createHandle } from './proxy-handle.ts';
import { refuse } from './proxy-replies.ts';
import { createProxySessions } from './proxy-sessions.ts';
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

  const handle = createHandle({
    credential,
    logger,
    sessions,
    upstream: { options: upstreamOptions, basePath: upstreamBasePath },
    limits: { maxRequestBytes, upstreamTimeoutMs },
  });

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

  const upstreamAddress = (): string => {
    if (boundPort === undefined) {
      throw new Error('The model proxy is not started');
    }

    return `${hostForUrl({ host: connectHost })}:${boundPort}`;
  };

  const openSession: ModelProxy['openSession'] = ({ runId, allowance, onUsage, onCall }) => {
    const baseUrl = `http://${upstreamAddress()}`;
    const standIn = sessions.open({ runId, allowance, onUsage, onCall });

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

  return { start, upstreamAddress, openSession, closeSession: sessions.close, stop };
};
