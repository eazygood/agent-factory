import { ApiErrorBodySchema } from '@agent-factory/contracts';
import type { z } from 'zod';

import { ApiError, UNREACHABLE_STATUS } from './api-error.ts';

// Without a timeout a hung request would leave its screen loading forever.
const REQUEST_TIMEOUT_MS = 20_000;

// A cancelled query is not a failure, so Query must see the abort itself.
const toTransportError = ({
  cause,
  signal,
}: {
  cause: unknown;
  signal: AbortSignal | undefined;
}) => {
  if (signal?.aborted) {
    return cause;
  }

  const message = cause instanceof Error ? cause.message : 'Network error';

  return new ApiError({ status: UNREACHABLE_STATUS, code: 'unreachable', message });
};

// Only a body that is not JSON is unreadable; one that never fully arrives is a transport failure.
const readJson = async ({
  response,
  signal,
}: {
  response: Response;
  signal: AbortSignal | undefined;
}): Promise<unknown> => {
  try {
    return (await response.json()) as unknown;
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      return undefined;
    }

    throw toTransportError({ cause, signal });
  }
};

// A proxy answers with HTML, so the envelope is parsed, never assumed.
const toApiError = async ({
  response,
  signal,
}: {
  response: Response;
  signal: AbortSignal | undefined;
}) => {
  const envelope = ApiErrorBodySchema.safeParse(await readJson({ response, signal }));

  if (envelope.success) {
    return new ApiError({ status: response.status, ...envelope.data.error });
  }

  return new ApiError({
    status: response.status,
    code: 'internal',
    message: response.statusText,
  });
};

// AbortSignal.any and AbortSignal.timeout are not used: the former needs Chrome 116,
// Firefox 124 or Safari 17.4, and a bundler target does not polyfill APIs.
const createRequestSignal = ({ signal }: { signal: AbortSignal | undefined }) => {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal?.reason);
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The request timed out', 'TimeoutError'));
  }, REQUEST_TIMEOUT_MS);

  if (signal?.aborted) {
    forwardAbort();
  } else {
    signal?.addEventListener('abort', forwardAbort, { once: true });
  }

  const dispose = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  };

  return { signal: controller.signal, dispose };
};

const ACCEPT_JSON = { accept: 'application/json' };

type HttpMethod = 'GET' | 'POST';

// The method is stated, never inferred from the body: a POST whose body is undefined stays a POST.
const toRequestInit = ({
  method,
  jsonBody,
}: {
  method: HttpMethod;
  jsonBody: unknown;
}): RequestInit =>
  method === 'GET'
    ? { headers: ACCEPT_JSON }
    : {
        method,
        headers: { ...ACCEPT_JSON, 'content-type': 'application/json' },
        body: JSON.stringify(jsonBody),
      };

const sendRequest = async ({
  path,
  signal,
  requestSignal,
  method,
  jsonBody,
}: {
  path: string;
  signal: AbortSignal | undefined;
  requestSignal: AbortSignal;
  method: HttpMethod;
  jsonBody: unknown;
}) => {
  try {
    return await fetch(path, { ...toRequestInit({ method, jsonBody }), signal: requestSignal });
  } catch (cause) {
    throw toTransportError({ cause, signal });
  }
};

// A read states no method and has no body; a write states POST and its body, even when that is
// undefined.
type RequestOptions<T> = {
  path: string;
  schema: z.ZodType<T>;
  signal?: AbortSignal;
} & ({ method?: 'GET'; jsonBody?: never } | { method: 'POST'; jsonBody: unknown });

const exchange = async <T>({
  path,
  schema,
  signal,
  method = 'GET',
  jsonBody,
  requestSignal,
}: RequestOptions<T> & { requestSignal: AbortSignal }): Promise<T> => {
  const response = await sendRequest({ path, signal, requestSignal, method, jsonBody });

  if (!response.ok) {
    throw await toApiError({ response, signal });
  }

  const parsed = schema.safeParse(await readJson({ response, signal }));

  if (!parsed.success) {
    console.error('Response broke its contract', { path, issues: parsed.error.issues });
    throw new ApiError({
      status: response.status,
      code: 'invalid_response',
      message: 'Unexpected response from the server',
    });
  }

  return parsed.data;
};

// The timeout stays armed until the body is read: a stalled body hangs like a stalled fetch.
export const apiRequest = async <T>(options: RequestOptions<T>): Promise<T> => {
  const request = createRequestSignal({ signal: options.signal });

  try {
    return await exchange({ ...options, requestSignal: request.signal });
  } finally {
    request.dispose();
  }
};

export const postJson = <T>({
  path,
  body,
  schema,
}: {
  path: string;
  body: unknown;
  schema: z.ZodType<T>;
}) => apiRequest({ path, schema, method: 'POST', jsonBody: body });
