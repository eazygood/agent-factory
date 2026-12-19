import type { IncomingMessage, RequestOptions, ServerResponse } from 'node:http';

import type { Logger } from '../../types.ts';
import { forwardUpstream } from './proxy-forward.ts';
import { standInFrom, upstreamHeaders } from './proxy-headers.ts';
import { applyBodyPolicy } from './proxy-body-policy.ts';
import { refuse } from './proxy-replies.ts';
import { matchRoute, readBody, type MatchedRoute } from './proxy-request.ts';
import type { createProxySessions } from './proxy-sessions.ts';
import type { ProxyCredential } from './proxy-types.ts';

type ProxySessions = ReturnType<typeof createProxySessions>;

export type ProxyHandleInput = {
  credential: ProxyCredential;
  logger: Logger;
  sessions: ProxySessions;
  upstream: { options: RequestOptions; basePath: string };
  limits: { maxRequestBytes: number; upstreamTimeoutMs: number };
};

type Forwardable = { body: Buffer } | { refused: true };

export const createHandle = ({
  credential,
  logger,
  sessions,
  upstream,
  limits,
}: ProxyHandleInput) => {
  // The body is read before a refusal is sent, so a client still writing it sees the 403 and not
  // a reset connection, which it would retry.
  const checkMetered = ({
    res,
    runId,
    body,
  }: {
    res: ServerResponse;
    runId: number;
    body: Buffer;
  }): Forwardable => {
    const remainingUsd = sessions.remainingUsdFor({ runId });

    if (remainingUsd <= 0) {
      sessions.markRefused({ runId, refusal: 'allowance_spent' });
      refuse({ res, logger, reason: 'allowance_spent' });

      return { refused: true };
    }

    const policy = applyBodyPolicy({ body, remainingUsd });

    if (policy.kind === 'refuse') {
      if (policy.reason !== 'unreadable_request') {
        sessions.markRefused({ runId, refusal: policy.reason });
      }

      refuse({ res, logger, reason: policy.reason });

      return { refused: true };
    }

    return { body: policy.body };
  };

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
    if (Number(req.headers['content-length']) > limits.maxRequestBytes) {
      refuse({ res, logger, reason: 'too_large' });

      return;
    }

    const read = await readBody({ req, maxBytes: limits.maxRequestBytes });

    if (read.kind === 'aborted') {
      return;
    }

    if (read.kind === 'too_large') {
      refuse({ res, logger, reason: 'too_large' });

      return;
    }

    const checked = route.metered
      ? checkMetered({ res, runId, body: read.body })
      : { body: read.body };

    if ('refused' in checked) {
      return;
    }

    const startedAt = new Date();

    await forwardUpstream({
      res,
      options: {
        ...upstream.options,
        method: req.method,
        path: `${upstream.basePath}${route.path}${route.search}`,
        headers: upstreamHeaders({
          headers: req.headers,
          credential,
          bodyLength: checked.body.length,
        }),
      },
      body: checked.body,
      metered: route.metered,
      timeoutMs: limits.upstreamTimeoutMs,
      logger,
      onCall: (call) => sessions.record({ runId, call, startedAt }),
    });
  };

  // The allowlist is checked before the credential, so what the proxy refuses never depends on
  // whether the caller holds a valid stand-in.
  return async ({ req, res }: { req: IncomingMessage; res: ServerResponse }): Promise<void> => {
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
};
