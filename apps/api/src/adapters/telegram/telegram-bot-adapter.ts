import { z } from 'zod';

import {
  TELEGRAM_LONG_POLL_SECONDS,
  TELEGRAM_REQUEST_TIMEOUT_MS,
} from '../../entities/telegram.ts';
import type { TelegramButton, TelegramPort } from '../../entities/telegram.ts';
import { NO_RESPONSE_STATUS, TelegramRequestError } from '../../errors/telegram-request-error.ts';
import { GetUpdatesResultSchema } from './telegram-update-schema.ts';

const TELEGRAM_API_BASE_URL = 'https://api.telegram.org';
const UPDATE_TYPES_READ = ['message', 'callback_query'];

export type TelegramFetch = (url: string, init: RequestInit) => Promise<Response>;

const EnvelopeSchema = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.number().int().optional().catch(undefined),
});
const IgnoredResultSchema = z.unknown();

// An unread body keeps the connection busy until it is garbage collected.
const discardBody = async ({ response }: { response: Response }): Promise<void> => {
  await response.body?.cancel().catch(() => undefined);
};

const inlineKeyboardOf = ({ buttons }: { buttons: TelegramButton[][] }) =>
  buttons.map((row) => row.map(({ text, data }) => ({ text, callback_data: data })));

// The token is part of the URL, so nothing built here may reach an error or a log.
const createTelegramCaller = ({ token, fetch }: { token: string; fetch: TelegramFetch }) => {
  return async <Result>({
    method,
    payload,
    resultSchema,
    signal,
  }: {
    method: string;
    payload: object;
    resultSchema: z.ZodType<Result>;
    signal?: AbortSignal;
  }): Promise<Result> => {
    signal?.throwIfAborted();

    const timeout = AbortSignal.timeout(TELEGRAM_REQUEST_TIMEOUT_MS);
    const requestSignal = signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
    const response = await fetch(`${TELEGRAM_API_BASE_URL}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: requestSignal,
    }).catch((error: unknown) => {
      // A stop or a timeout is the caller's to tell apart; any other failure may quote the URL.
      if (requestSignal.aborted) {
        throw error;
      }

      throw new TelegramRequestError({ method, status: NO_RESPONSE_STATUS });
    });

    if (!response.ok) {
      await discardBody({ response });
      throw new TelegramRequestError({ method, status: response.status });
    }

    // A JSON syntax error quotes the text it choked on, which may hold the owner's message.
    const envelope = EnvelopeSchema.safeParse(await response.json().catch(() => undefined));

    if (!envelope.success) {
      throw new TelegramRequestError({ method, status: response.status, unexpectedResponse: true });
    }

    if (!envelope.data.ok) {
      throw new TelegramRequestError({
        method,
        status: response.status,
        telegramErrorCode: envelope.data.error_code,
      });
    }

    const result = resultSchema.safeParse(envelope.data.result);

    if (!result.success) {
      throw new TelegramRequestError({ method, status: response.status, unexpectedResponse: true });
    }

    return result.data;
  };
};

export const createTelegramBot = ({
  token,
  fetch,
}: {
  token: string;
  fetch: TelegramFetch;
}): TelegramPort => {
  const call = createTelegramCaller({ token, fetch });

  return {
    getUpdates: ({ offset, signal }) =>
      call({
        method: 'getUpdates',
        payload: {
          ...(offset === null ? {} : { offset }),
          timeout: TELEGRAM_LONG_POLL_SECONDS,
          allowed_updates: UPDATE_TYPES_READ,
        },
        resultSchema: GetUpdatesResultSchema,
        signal,
      }),
    // No parse_mode: the text is plain, so what the owner wrote cannot be read as markup.
    sendMessage: async ({ chatId, text, buttons }) => {
      await call({
        method: 'sendMessage',
        payload: {
          chat_id: chatId,
          text,
          // A preview makes Telegram fetch a link in the text, which may be one the agent chose.
          link_preview_options: { is_disabled: true },
          ...(buttons === undefined || buttons.length === 0
            ? {}
            : { reply_markup: { inline_keyboard: inlineKeyboardOf({ buttons }) } }),
        },
        resultSchema: IgnoredResultSchema,
      });
    },
    answerButton: async ({ callbackQueryId, text }) => {
      await call({
        method: 'answerCallbackQuery',
        payload: { callback_query_id: callbackQueryId, ...(text === undefined ? {} : { text }) },
        resultSchema: IgnoredResultSchema,
      });
    },
    removeButtons: async ({ chatId, messageId }) => {
      await call({
        method: 'editMessageReplyMarkup',
        payload: { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } },
        resultSchema: IgnoredResultSchema,
      });
    },
  };
};
