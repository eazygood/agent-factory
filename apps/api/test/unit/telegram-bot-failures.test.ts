import { describe, expect, it } from 'vitest';

import { createTelegramBot } from '../../src/adapters/telegram/telegram-bot-adapter.ts';
import { TelegramRequestError } from '../../src/errors/telegram-request-error.ts';
import {
  BODY_SECRET,
  BOT_TOKEN,
  createFakeTelegram,
  failureOf,
  okReply,
  setupTelegramBot as setup,
} from '../support/fake-telegram.ts';

const API_URL = `https://api.telegram.org/bot${BOT_TOKEN}`;
const CHAT_ID = 777;
const HTTP_UNAUTHORIZED = 401;
const HTTP_OK = 200;
const TELEGRAM_BAD_REQUEST = 400;
const NO_RESPONSE_STATUS = 0;

describe('createTelegramBot failures', () => {
  const errorBody = { ok: false, error_code: TELEGRAM_BAD_REQUEST, description: BODY_SECRET };

  it.each([
    {
      title: 'an HTTP 401',
      reply: { status: HTTP_UNAUTHORIZED, body: { ...errorBody, error_code: HTTP_UNAUTHORIZED } },
      status: HTTP_UNAUTHORIZED,
    },
    { title: 'ok false in a 200 body', reply: { body: errorBody }, status: HTTP_OK },
  ])(
    'a failed call throws TelegramRequestError whose message and properties never contain the token ($title)',
    async ({ reply, status }) => {
      const { bot } = setup({ reply });

      const error = await failureOf({
        attempt: bot.sendMessage({ chatId: CHAT_ID, text: `${BOT_TOKEN} ${BODY_SECRET}` }),
      });

      expect(error).toBeInstanceOf(TelegramRequestError);

      const { message } = error as TelegramRequestError;
      const serialized = JSON.stringify(error);

      expect((error as TelegramRequestError).status).toBe(status);
      expect(message).toContain('sendMessage');

      for (const secret of [BOT_TOKEN, BODY_SECRET, 'api.telegram.org']) {
        expect(message).not.toContain(secret);
        expect(serialized).not.toContain(secret);
      }
    },
  );

  it('keeps the error code of ok false only when it is a number', async () => {
    const withNumber = await failureOf({
      attempt: setup({ reply: { body: errorBody } }).bot.answerButton({ callbackQueryId: 'q1' }),
    });
    const withText = await failureOf({
      attempt: setup({
        reply: { body: { ok: false, error_code: `400 ${BODY_SECRET}` } },
      }).bot.answerButton({ callbackQueryId: 'q1' }),
    });

    expect((withNumber as TelegramRequestError).telegramErrorCode).toBe(TELEGRAM_BAD_REQUEST);
    expect((withText as TelegramRequestError).telegramErrorCode).toBeUndefined();
    expect(JSON.stringify(withText)).not.toContain(BODY_SECRET);
    expect((withText as TelegramRequestError).message).not.toContain(BODY_SECRET);
  });

  it.each([
    { title: 'a result that is not a list', reply: okReply({ result: BODY_SECRET }) },
    { title: 'a body without ok', reply: { body: { result: [], note: BODY_SECRET } } },
    { title: 'a body that is not JSON', reply: { text: `${BOT_TOKEN} ${BODY_SECRET}` } },
  ])(
    'a body that fails the schema throws TelegramRequestError without quoting the body ($title)',
    async ({ reply }) => {
      const { bot } = setup({ reply });

      const error = await failureOf({
        attempt: bot.getUpdates({ offset: null, signal: new AbortController().signal }),
      });

      expect(error).toBeInstanceOf(TelegramRequestError);
      expect((error as TelegramRequestError).message).toContain('unexpected response');

      for (const secret of [BOT_TOKEN, BODY_SECRET]) {
        expect((error as TelegramRequestError).message).not.toContain(secret);
        expect(JSON.stringify(error)).not.toContain(secret);
      }
    },
  );

  it('a fetch that rejects with the URL in its message throws TelegramRequestError without it', async () => {
    const { bot } = setup({
      reply: { rejectWith: new TypeError(`Failed to parse URL from ${API_URL}/sendMessage`) },
    });

    const error = await failureOf({ attempt: bot.sendMessage({ chatId: CHAT_ID, text: 'hi' }) });

    expect(error).toBeInstanceOf(TelegramRequestError);
    expect((error as TelegramRequestError).status).toBe(NO_RESPONSE_STATUS);
    expect((error as TelegramRequestError).cause).toBeUndefined();
    expect((error as TelegramRequestError).message).not.toContain(BOT_TOKEN);
    expect(JSON.stringify(error)).not.toContain(BOT_TOKEN);
  });

  it('a call stopped by its signal rejects with the abort itself, not a request error', async () => {
    const controller = new AbortController();
    const abort = new DOMException('stopped', 'AbortError');
    const { fetch } = createFakeTelegram({ reply: { rejectWith: abort } });
    const bot = createTelegramBot({
      token: BOT_TOKEN,
      fetch: (url, init) => {
        controller.abort(abort);

        return fetch(url, init);
      },
    });

    await expect(bot.getUpdates({ offset: null, signal: controller.signal })).rejects.toBe(abort);
  });
});
