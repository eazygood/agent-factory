import {
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type RequestOptions,
  type ServerResponse,
} from 'node:http';
import { request as httpsRequest } from 'node:https';

import type { CallUsage } from '../../entities/model-usage.ts';
import type { Logger } from '../../types.ts';
import { HTTP_SUCCESS_BELOW, HTTP_SUCCESS_MIN } from './proxy-constants.ts';
import { replyHeaders } from './proxy-headers.ts';
import { createCallMeter, type CallMeter } from './proxy-metering.ts';
import { refuse } from './proxy-replies.ts';

export type ForwardInput = {
  res: ServerResponse;
  options: RequestOptions;
  body: Buffer;
  metered: boolean;
  timeoutMs: number;
  logger: Logger;
  onCall: (call: CallUsage | null) => void;
};

const isSuccess = ({ status }: { status: number }): boolean =>
  status >= HTTP_SUCCESS_MIN && status < HTTP_SUCCESS_BELOW;

// Resolves once the exchange is over and its call, if it was one, has been handed to onCall.
// Whichever of the several endings comes first wins; the rest find it already settled.
export const forwardUpstream = ({
  res,
  options,
  body,
  metered,
  timeoutMs,
  logger,
  onCall,
}: ForwardInput): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  let upstreamReq: ClientRequest | undefined;
  let upstreamRes: IncomingMessage | undefined;
  let meter: CallMeter | undefined;
  let settled = false;
  let timer: NodeJS.Timeout | undefined;

  const countCall = async (): Promise<void> => {
    if (meter === undefined) {
      return;
    }

    const call = await meter.finish().catch(() => null);

    if (call === null) {
      logger.warn({}, 'model proxy could not read usage from a reply');
    }

    onCall(call);
  };

  const settle = (): void => {
    if (settled) {
      return;
    }

    settled = true;
    clearTimeout(timer);

    if (upstreamRes?.complete !== true) {
      upstreamReq?.destroy();
    }

    void countCall()
      .catch(() => logger.error({}, 'model proxy could not record a call'))
      .finally(resolve);
  };

  // Once the status line has gone out the only honest ending is to cut the reply short, which
  // also aborts upstream; the usage seen so far is still counted.
  const fail = ({ reason }: { reason: 'upstream_unreachable' | 'upstream_timeout' }): void => {
    if (res.headersSent) {
      logger.warn({ reason }, 'model proxy cut a reply short');
      res.destroy();
    } else {
      refuse({ res, logger, reason });
    }

    settle();
  };

  // The deadline for the reply headers, then for each gap between chunks: it limits silence, not
  // the length of a stream that is still producing tokens.
  const armTimer = (): void => {
    if (settled) {
      return;
    }

    clearTimeout(timer);
    timer = setTimeout(() => fail({ reason: 'upstream_timeout' }), timeoutMs);
  };

  const onUpstreamError = (error: NodeJS.ErrnoException): void => {
    if (settled) {
      return;
    }

    logger.warn({ code: error.code }, 'model proxy upstream error');
    fail({ reason: 'upstream_unreachable' });
  };

  const onResponse = (incoming: IncomingMessage): void => {
    const status = incoming.statusCode ?? 0;

    upstreamRes = incoming;
    armTimer();
    meter =
      metered && isSuccess({ status }) ? createCallMeter({ headers: incoming.headers }) : undefined;
    res.writeHead(status, replyHeaders({ headers: incoming.headers }));
    res.flushHeaders();
    incoming.on('data', (chunk: Buffer) => {
      armTimer();
      meter?.push({ chunk });
    });
    incoming.pipe(res);
    incoming.once('end', settle);
    incoming.once('close', () => {
      if (!incoming.complete) {
        res.destroy();
        settle();
      }
    });
    incoming.on('error', onUpstreamError);
  };

  armTimer();

  try {
    const send: typeof httpRequest = options.protocol === 'https:' ? httpsRequest : httpRequest;

    upstreamReq = send({ ...options, agent: false }, onResponse);
  } catch {
    // A credential or path node refuses to send; the reason can quote it, so it is not logged.
    fail({ reason: 'upstream_unreachable' });

    return promise;
  }

  upstreamReq.on('error', onUpstreamError);
  res.on('error', () => undefined);
  res.once('close', () => {
    if (!res.writableFinished) {
      settle();
    }
  });
  upstreamReq.end(body);

  return promise;
};
