import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export const REFUSAL_BODY = 'secret-ish-body';
const REFUSAL_STATUS = 500;
const ACCEPTED_STATUS = 200;
const LOOPBACK = '127.0.0.1';
const ANY_FREE_PORT = 0;

export type SeenRequest = {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: Buffer;
};

export type FakeLangfuse = {
  url: string;
  seen: SeenRequest[];
  close: () => Promise<void>;
};

// What Langfuse does with a request: take it, turn it down with a body worth never logging, or
// never answer.
export type LangfuseBehavior = 'accept' | 'refuse' | 'hang';

export const startFakeLangfuse = async ({
  behavior,
}: {
  behavior: LangfuseBehavior;
}): Promise<FakeLangfuse> => {
  const seen: SeenRequest[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];

    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      seen.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks),
      });

      if (behavior === 'hang') {
        return;
      }

      response.statusCode = behavior === 'refuse' ? REFUSAL_STATUS : ACCEPTED_STATUS;
      response.end(behavior === 'refuse' ? REFUSAL_BODY : undefined);
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(ANY_FREE_PORT, LOOPBACK, resolve);
  });

  const { port } = server.address() as AddressInfo;

  return {
    url: `http://${LOOPBACK}:${port}`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
};
