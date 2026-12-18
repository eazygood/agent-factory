import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { inspect } from 'node:util';
import { vi, type Mock } from 'vitest';

import {
  createModelProxy,
  type ModelProxy,
  type ProxyCredential,
} from '../../src/adapters/model/model-proxy.ts';
import type { ModelUsage } from '../../src/entities/model-usage.ts';
import type { MeteredCall } from '../../src/entities/run-tracing.ts';
import type { Logger } from '../../src/types.ts';
import { createFakeAnthropic, type FakeAnthropic } from './fake-anthropic.ts';

export const LOOPBACK = '127.0.0.1';
export const MESSAGES_PATH = '/v1/messages?beta=true';
export const REQUEST_BODY = '{"model":"claude-sonnet-5-5","messages":[]}';

// Canaries: a leak of any of these into a log line is a failure.
export const REAL_API_KEY = 'real-api-key-canary-0123456789abcdef';
export const REAL_OPENROUTER_KEY = 'real-openrouter-key-canary-fedcba9876543210';
export const API_KEY_CREDENTIAL: ProxyCredential = { kind: 'api_key', value: REAL_API_KEY };
export const OPENROUTER_CREDENTIAL: ProxyCredential = {
  kind: 'openrouter',
  value: REAL_OPENROUTER_KEY,
};

// JSON.stringify prints an Error as {}, which would hide the message and stack a logger such as
// pino writes for `{ err }`. inspect shows them, and the cause chain too.
const FULL_DEPTH = { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity };

export type LoggedEntry = { level: 'info' | 'warn' | 'error'; details: object; message: string };
export type LoggerCapture = Logger & { entries: LoggedEntry[]; text: () => string };

export const loggerCapture = (): LoggerCapture => {
  const entries: LoggedEntry[] = [];
  const record =
    (level: LoggedEntry['level']) =>
    (details: object, message: string): void => {
      entries.push({ level, details, message });
    };

  return {
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    entries,
    text: () => inspect(entries, FULL_DEPTH),
  };
};

export const authHeadersFor = ({
  kind,
  standIn,
}: {
  kind: ProxyCredential['kind'];
  standIn: string;
}): Record<string, string> =>
  kind === 'api_key' ? { 'x-api-key': standIn } : { authorization: `Bearer ${standIn}` };

type UsageSink = Mock<(usage: ModelUsage) => void>;
type CallSink = Mock<(call: MeteredCall) => void>;

export type OpenedSession = {
  runId: number;
  env: Record<string, string>;
  standIn: string;
  billing: 'api_key';
  baseUrl: string;
  authHeaders: Record<string, string>;
  onUsage: UsageSink;
  onCall: CallSink;
};

export type ProxyHarness = {
  fake: FakeAnthropic;
  proxy: ModelProxy;
  logger: LoggerCapture;
  open: (input?: { runId?: number; onUsage?: UsageSink; onCall?: CallSink }) => OpenedSession;
};

const running: { fake: FakeAnthropic; proxy: ModelProxy }[] = [];

// The upstream goes first: a request it still holds would keep the proxy's stop waiting.
export const stopHarnesses = async (): Promise<void> => {
  for (const { fake, proxy } of running.splice(0)) {
    await fake.stop();
    await proxy.stop();
  }
};

export const startHarness = async ({
  credential = API_KEY_CREDENTIAL,
  upstreamPath = '',
  limits,
}: {
  credential?: ProxyCredential;
  upstreamPath?: string;
  limits?: { maxRequestBytes?: number; upstreamTimeoutMs?: number };
} = {}): Promise<ProxyHarness> => {
  const fake = await createFakeAnthropic();
  const logger = loggerCapture();
  const proxy = createModelProxy({
    credential,
    bindHost: LOOPBACK,
    connectHost: LOOPBACK,
    upstreamUrl: `${fake.url}${upstreamPath}`,
    logger,
    limits,
  });

  running.push({ fake, proxy });
  await proxy.start();

  return {
    fake,
    proxy,
    logger,
    open: ({ runId = 1, onUsage = vi.fn(), onCall = vi.fn() } = {}) => {
      const session = proxy.openSession({ runId, onUsage, onCall });

      return {
        ...session,
        runId,
        onUsage,
        onCall,
        baseUrl: session.env.ANTHROPIC_BASE_URL ?? '',
        authHeaders: authHeadersFor({ kind: credential.kind, standIn: session.standIn }),
      };
    },
  };
};

export type CallInput = {
  baseUrl: string;
  method?: string;
  path?: string;
  headers?: Record<string, string>;
  // An array is sent as separate writes with no content-length (chunked).
  body?: string | string[];
};

export type ProxyReply = {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
  // The connection ended before the body did.
  truncated: boolean;
};

export const startCall = ({
  baseUrl,
  method = 'POST',
  path = MESSAGES_PATH,
  headers = {},
  body = REQUEST_BODY,
}: CallInput) => {
  const { hostname, port } = new URL(baseUrl);
  const request = httpRequest({ hostname, port, method, path, headers, agent: false });
  const response = new Promise<IncomingMessage>((resolve, reject) => {
    request.once('response', resolve);
    request.once('error', reject);
  });

  if (Array.isArray(body)) {
    for (const chunk of body) {
      request.write(chunk);
    }

    request.end();
  } else {
    request.end(body);
  }

  return { request, response };
};

export const readReply = ({ response }: { response: IncomingMessage }): Promise<ProxyReply> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];

    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('error', () => undefined);
    response.on('close', () => {
      resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks),
        truncated: !response.complete,
      });
    });
  });

export const callProxy = async (input: CallInput): Promise<ProxyReply> =>
  await readReply({ response: await startCall(input).response });

export const replyJson = ({ reply }: { reply: ProxyReply }): unknown =>
  JSON.parse(reply.body.toString());
