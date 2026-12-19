import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';

export const MESSAGES_PATH = '/v1/messages?beta=true';
export const REQUEST_BODY = '{"model":"claude-sonnet-5-5","max_tokens":1024,"messages":[]}';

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
