import type { ServerResponse } from 'node:http';

import type { Logger } from '../../types.ts';
import {
  HTTP_BAD_GATEWAY,
  HTTP_BAD_REQUEST,
  HTTP_FORBIDDEN,
  HTTP_GATEWAY_TIMEOUT,
  HTTP_PAYLOAD_TOO_LARGE,
  HTTP_UNAUTHORIZED,
} from './proxy-constants.ts';

// Fixed text only. A reply or a log line that quoted the request, a header or an upstream error
// could hand a secret back to the caller or the log.
const REFUSALS = {
  unauthorized: {
    status: HTTP_UNAUTHORIZED,
    type: 'authentication_error',
    message: 'The proxy credential is missing or not valid.',
  },
  not_allowed: {
    status: HTTP_FORBIDDEN,
    type: 'permission_error',
    message: 'The proxy does not forward this request.',
  },
  // Both are 403s because Claude Code does not retry one.
  allowance_spent: {
    status: HTTP_FORBIDDEN,
    type: 'permission_error',
    message: "The run's spending allowance is used up.",
  },
  unpriced_model: {
    status: HTTP_FORBIDDEN,
    type: 'permission_error',
    message: 'The requested model has no price.',
  },
  // A 400, and not a budget refusal: nothing was spent and nothing ran out.
  unreadable_request: {
    status: HTTP_BAD_REQUEST,
    type: 'invalid_request_error',
    message: 'The proxy only forwards a message request that names a model and a max_tokens.',
  },
  too_large: {
    status: HTTP_PAYLOAD_TOO_LARGE,
    type: 'request_too_large',
    message: 'The request body is too large.',
  },
  upstream_unreachable: {
    status: HTTP_BAD_GATEWAY,
    type: 'api_error',
    message: 'The proxy could not reach the model API.',
  },
  upstream_timeout: {
    status: HTTP_GATEWAY_TIMEOUT,
    type: 'api_error',
    message: 'The model API did not answer in time.',
  },
} as const;

export type RefusalReason = keyof typeof REFUSALS;

export const refuse = ({
  res,
  logger,
  reason,
}: {
  res: ServerResponse;
  logger: Logger;
  reason: RefusalReason;
}): void => {
  const { status, type, message } = REFUSALS[reason];

  logger.warn({ status, reason }, 'model proxy refused a request');

  if (res.headersSent) {
    res.destroy();

    return;
  }

  const body = JSON.stringify({ type: 'error', error: { type, message } });

  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
    connection: 'close',
  });
  res.end(body);
};
