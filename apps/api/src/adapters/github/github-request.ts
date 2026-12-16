import type { z } from 'zod';

import { GITHUB_REQUEST_TIMEOUT_MS } from '../../entities/run-constants.ts';
import type { CallLimits } from '../../entities/run-ports.ts';
import { GithubRequestError } from '../../errors/github-request-error.ts';

const GITHUB_API_BASE_URL = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const USER_AGENT = 'agent-factory';

export type GithubFetch = (url: string, init: RequestInit) => Promise<Response>;

type RequestInput = {
  method: string;
  path: string;
  // Absent for the public endpoints, which answer an App JWT with 401.
  token?: string;
  body?: object;
} & CallLimits;

// An unread body keeps the connection busy until it is garbage collected.
export const discardBody = async ({ response }: { response: Response }): Promise<void> => {
  await response.body?.cancel().catch(() => undefined);
};

// The cap is what keeps a call shorter than the run lease, so a caller can only lower it.
const requestSignal = ({ signal, timeoutMs }: CallLimits): AbortSignal => {
  const timeout = AbortSignal.timeout(
    Math.min(timeoutMs ?? GITHUB_REQUEST_TIMEOUT_MS, GITHUB_REQUEST_TIMEOUT_MS),
  );

  return signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
};

export type GithubRequester = ReturnType<typeof createGithubRequester>;

// Every failure is a GithubRequestError built from the status, the method and the path alone.
export const createGithubRequester = ({ fetch }: { fetch: GithubFetch }) => {
  const send = async ({
    method,
    path,
    token,
    body,
    ...limits
  }: RequestInput): Promise<Response> => {
    // A stopped run makes no request at all, whatever the fetch would have done with the signal.
    limits.signal?.throwIfAborted();

    const response = await fetch(`${GITHUB_API_BASE_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        'User-Agent': USER_AGENT,
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: requestSignal(limits),
    });

    if (!response.ok) {
      await discardBody({ response });
      throw new GithubRequestError({ status: response.status, method, path });
    }

    return response;
  };

  const sendForJson = async <Shape>({
    schema,
    ...input
  }: RequestInput & { schema: z.ZodType<Shape> }): Promise<Shape> => {
    const response = await send(input);
    // A JSON syntax error quotes the text it choked on, which may hold the token.
    const parsed = schema.safeParse(await response.json().catch(() => undefined));

    if (!parsed.success) {
      throw new GithubRequestError({
        status: response.status,
        method: input.method,
        path: input.path,
        unexpectedResponse: true,
      });
    }

    return parsed.data;
  };

  return { send, sendForJson };
};
