import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  TELEGRAM_LONG_POLL_SECONDS,
  TELEGRAM_REQUEST_TIMEOUT_MS,
} from '../../src/entities/telegram.ts';
import { BOT_TOKEN, setupTelegramBot as setup } from '../support/fake-telegram.ts';

const API_URL = `https://api.telegram.org/bot${BOT_TOKEN}`;
const CHAT_ID = 777;
const MESSAGE_ID = 31;
const OFFSET = 1001;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createTelegramBot requests', () => {
  it('getUpdates long-polls with the offset and only the update types the bot reads', async () => {
    const { bot, calls } = setup();

    await bot.getUpdates({ offset: OFFSET, signal: new AbortController().signal });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${API_URL}/getUpdates`);
    expect(calls[0]?.headers['Content-Type']).toBe('application/json');
    expect(calls[0]?.body).toEqual({
      offset: OFFSET,
      timeout: TELEGRAM_LONG_POLL_SECONDS,
      allowed_updates: ['message', 'callback_query'],
    });
  });

  it('getUpdates sends no offset when it has none', async () => {
    const { bot, calls } = setup();

    await bot.getUpdates({ offset: null, signal: new AbortController().signal });

    expect(calls[0]?.body).not.toHaveProperty('offset');
  });

  it('caps every call by the request timeout and stops it with the caller signal', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { bot, calls } = setup();
    const controller = new AbortController();

    await bot.getUpdates({ offset: null, signal: controller.signal });
    await bot.answerButton({ callbackQueryId: 'q1' });

    expect(timeout).toHaveBeenCalledTimes(2);
    expect(timeout).toHaveBeenCalledWith(TELEGRAM_REQUEST_TIMEOUT_MS);
    expect(calls[0]?.signal?.aborted).toBe(false);

    controller.abort();

    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(calls[1]?.signal?.aborted).toBe(false);
  });

  it('getUpdates with a stopped signal makes no request', async () => {
    const { bot, calls } = setup();
    const controller = new AbortController();

    controller.abort();

    await expect(bot.getUpdates({ offset: null, signal: controller.signal })).rejects.toBe(
      controller.signal.reason,
    );
    expect(calls).toHaveLength(0);
  });

  it('sendMessage sends plain text without a keyboard or a parse mode', async () => {
    const { bot, calls } = setup();

    await bot.sendMessage({ chatId: CHAT_ID, text: '*not markup*' });

    expect(calls[0]?.url).toBe(`${API_URL}/sendMessage`);
    // A preview makes Telegram fetch a link in the text, which may be one the agent chose.
    expect(calls[0]?.body).toEqual({
      chat_id: CHAT_ID,
      text: '*not markup*',
      link_preview_options: { is_disabled: true },
    });
  });

  it('sendMessage sends inline_keyboard and never parse_mode', async () => {
    const { bot, calls } = setup();

    await bot.sendMessage({
      chatId: CHAT_ID,
      text: 'Create it?',
      buttons: [
        [
          { text: 'Create', data: 'create:5' },
          { text: 'Cancel', data: 'cancel:5' },
        ],
        [{ text: 'Edit', data: 'edit:5' }],
      ],
    });

    expect(calls[0]?.body).toEqual({
      chat_id: CHAT_ID,
      text: 'Create it?',
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Create', callback_data: 'create:5' },
            { text: 'Cancel', callback_data: 'cancel:5' },
          ],
          [{ text: 'Edit', callback_data: 'edit:5' }],
        ],
      },
    });
    expect(calls[0]?.body).not.toHaveProperty('parse_mode');
  });

  it('answerButton answers the callback query, with the text only when there is one', async () => {
    const { bot, calls } = setup();

    await bot.answerButton({ callbackQueryId: 'q1', text: 'Done' });
    await bot.answerButton({ callbackQueryId: 'q2' });

    expect(calls[0]?.url).toBe(`${API_URL}/answerCallbackQuery`);
    expect(calls[0]?.body).toEqual({ callback_query_id: 'q1', text: 'Done' });
    expect(calls[1]?.body).toEqual({ callback_query_id: 'q2' });
  });

  it('removeButtons edits the message to an empty keyboard', async () => {
    const { bot, calls } = setup();

    await bot.removeButtons({ chatId: CHAT_ID, messageId: MESSAGE_ID });

    expect(calls[0]?.url).toBe(`${API_URL}/editMessageReplyMarkup`);
    expect(calls[0]?.body).toEqual({
      chat_id: CHAT_ID,
      message_id: MESSAGE_ID,
      reply_markup: { inline_keyboard: [] },
    });
  });
});
