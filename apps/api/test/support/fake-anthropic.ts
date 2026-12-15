import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const HTTP_OK = 200;
const LOOPBACK = '127.0.0.1';

export type RecordedUpstreamRequest = {
  method: string;
  // Path and query exactly as the upstream received them.
  url: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
  // Set when the connection dropped before the reply was complete.
  closedEarly: boolean;
};

export type UpstreamResponder = (input: {
  request: RecordedUpstreamRequest;
  res: ServerResponse;
}) => Promise<void> | void;

export const DESTROY_CONNECTION = Symbol('destroy-connection');

// A string or buffer is written; a promise is awaited (a gate the test releases); the symbol
// drops the connection, as an upstream that dies mid-stream does.
export type ReplyPart = string | Buffer | Promise<void> | typeof DESTROY_CONNECTION;

type ReplyShape = { status?: number; contentType?: string; headers?: Record<string, string> };

export const respondBytes =
  ({
    status = HTTP_OK,
    contentType = 'application/json',
    headers = {},
    body = '',
  }: ReplyShape & { body?: string | Buffer }): UpstreamResponder =>
  ({ res }) => {
    res.writeHead(status, { 'content-type': contentType, ...headers });
    res.end(body);
  };

export const respondParts =
  ({
    status = HTTP_OK,
    contentType = 'text/event-stream',
    headers = {},
    parts,
  }: ReplyShape & { parts: ReplyPart[] }): UpstreamResponder =>
  async ({ res }) => {
    res.writeHead(status, { 'content-type': contentType, ...headers });
    res.flushHeaders();

    for (const part of parts) {
      if (part === DESTROY_CONNECTION) {
        res.destroy();
        return;
      }

      if (part instanceof Promise) {
        await part;
        continue;
      }

      res.write(part);
    }

    res.end();
  };

// Neither headers nor a body: the request stays open until the proxy gives up.
export const respondNothing: UpstreamResponder = () => undefined;

export type FakeAnthropic = {
  url: string;
  requests: RecordedUpstreamRequest[];
  respondWith: (responder: UpstreamResponder) => void;
  stop: () => Promise<void>;
};

// A local upstream that records what it receives and answers as scripted. No real network.
export const createFakeAnthropic = async (): Promise<FakeAnthropic> => {
  const requests: RecordedUpstreamRequest[] = [];
  let responder: UpstreamResponder = respondBytes({ body: '{}' });

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const request: RecordedUpstreamRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks),
        closedEarly: false,
      };

      requests.push(request);
      res.on('close', () => {
        request.closedEarly ||= !res.writableFinished;
      });
      void Promise.resolve(responder({ request, res })).catch(() => res.destroy());
    });
  });

  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));

  const { port } = server.address() as AddressInfo;

  return {
    url: `http://${LOOPBACK}:${port}`,
    requests,
    respondWith: (next) => {
      responder = next;
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
};
