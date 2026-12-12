export type RecordedRequest = {
  method: string;
  url: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | null | undefined;
};

// `hang` never answers: the request stays open until its signal aborts, as a stalled one does.
export type FakeReply = { status?: number; body?: unknown; text?: string; hang?: boolean };

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

const nextReply = ({ reply }: { reply: FakeReply | FakeReply[] | undefined }) => {
  if (!Array.isArray(reply)) {
    return reply;
  }

  // A sequence is consumed in order and its last entry repeats.
  return reply.length > 1 ? reply.shift() : reply[0];
};

// What a real fetch rejects with when its signal aborts: the signal's own reason, an Error here.
const reasonOf = ({ signal }: { signal: AbortSignal }): Error => signal.reason as Error;

const waitForAbort = ({ signal }: { signal: AbortSignal | null | undefined }): Promise<Response> =>
  new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(reasonOf({ signal })), { once: true });
  });

// Replies are keyed "METHOD /path"; an unknown route answers 404 so a wrong path fails loudly.
export const createFakeGithub = ({
  replies,
}: {
  replies: Record<string, FakeReply | FakeReply[]>;
}) => {
  const calls: RecordedRequest[] = [];

  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method ?? 'GET';
    const { pathname } = new URL(url);

    calls.push({
      method,
      url,
      path: pathname,
      headers: init.headers as Record<string, string>,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      signal: init.signal,
    });

    // Like the real fetch: a signal that is already aborted rejects without a request.
    if (init.signal?.aborted) {
      return Promise.reject(reasonOf({ signal: init.signal }));
    }

    const reply = nextReply({ reply: replies[`${method} ${pathname}`] });

    if (reply === undefined) {
      return Promise.resolve(new Response('{"message":"no route"}', { status: HTTP_NOT_FOUND }));
    }

    if (reply.hang) {
      return waitForAbort({ signal: init.signal });
    }

    const text = reply.text ?? JSON.stringify(reply.body ?? {});

    return Promise.resolve(new Response(text, { status: reply.status ?? HTTP_OK }));
  };

  return { fetch, calls };
};
