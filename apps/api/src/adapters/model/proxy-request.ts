import type { IncomingMessage } from 'node:http';

import { ALLOWED_PATHS } from './proxy-constants.ts';

const QUERY_START = '?';

export type MatchedRoute = { metered: boolean; path: string; search: string };

export type BodyRead = { kind: 'body'; body: Buffer } | { kind: 'too_large' } | { kind: 'aborted' };

// Method and path are matched exactly as sent, and the matched path is what goes upstream. A dot
// segment, `//host`, a backslash or an encoded letter is never normalized into an allowed path.
export const matchRoute = ({
  method,
  url,
}: {
  method: string | undefined;
  url: string | undefined;
}): MatchedRoute | null => {
  const target = url ?? '';
  const queryAt = target.indexOf(QUERY_START);
  const path = queryAt === -1 ? target : target.slice(0, queryAt);
  const search = queryAt === -1 ? '' : target.slice(queryAt);
  const route = ALLOWED_PATHS.get(`${method ?? ''} ${path}`);

  return route === undefined ? null : { metered: route.metered, path, search };
};

export const readBody = ({
  req,
  maxBytes,
}: {
  req: IncomingMessage;
  maxBytes: number;
}): Promise<BodyRead> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (result: BodyRead): void => {
      if (!done) {
        done = true;
        resolve(result);
      }
    };

    // Past the limit the data keeps flowing and is dropped, so the client can finish and read
    // the 413.
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;

      if (size > maxBytes) {
        chunks.length = 0;
        finish({ kind: 'too_large' });

        return;
      }

      chunks.push(chunk);
    });
    req.once('end', () => finish({ kind: 'body', body: Buffer.concat(chunks) }));
    req.once('error', () => finish({ kind: 'aborted' }));
    req.once('close', () => finish({ kind: 'aborted' }));
  });
