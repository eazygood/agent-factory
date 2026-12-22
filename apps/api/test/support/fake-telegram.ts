import { createTelegramBot } from '../../src/adapters/telegram/telegram-bot-adapter.ts';

export const BOT_TOKEN = '123456789:AAHfakeTokenSecretValue0123456789abc';
export const BODY_SECRET = 'secret-text-from-telegram';

const HTTP_OK = 200;

export type RecordedTelegramCall = {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal: AbortSignal | null | undefined;
};

export type FakeTelegramReply = {
  status?: number;
  body?: unknown;
  text?: string;
  // What a failed network call does: the fetch rejects instead of answering.
  rejectWith?: Error;
};

export const okReply = ({ result }: { result: unknown }): FakeTelegramReply => ({
  body: { ok: true, result },
});

export const createFakeTelegram = ({ reply }: { reply: FakeTelegramReply }) => {
  const calls: RecordedTelegramCall[] = [];

  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string) as Record<string, unknown>,
      signal: init.signal,
    });

    if (reply.rejectWith) {
      return Promise.reject(reply.rejectWith);
    }

    const text = reply.text ?? JSON.stringify(reply.body ?? {});

    return Promise.resolve(new Response(text, { status: reply.status ?? HTTP_OK }));
  };

  return { fetch, calls };
};

export const setupTelegramBot = ({
  reply = okReply({ result: [] }),
}: { reply?: FakeTelegramReply } = {}) => {
  const { fetch, calls } = createFakeTelegram({ reply });

  return { bot: createTelegramBot({ token: BOT_TOKEN, fetch }), calls };
};

export const failureOf = async ({ attempt }: { attempt: Promise<unknown> }): Promise<unknown> => {
  try {
    await attempt;
  } catch (error) {
    return error;
  }

  throw new Error('the call was expected to fail');
};
