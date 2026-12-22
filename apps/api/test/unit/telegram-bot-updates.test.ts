import { describe, expect, it } from 'vitest';

import { createTelegramBot } from '../../src/adapters/telegram/telegram-bot-adapter.ts';
import type { TelegramUpdate } from '../../src/entities/telegram.ts';
import { BOT_TOKEN, createFakeTelegram, okReply } from '../support/fake-telegram.ts';

const USER_ID = 4242;
const CHAT_ID = 4242;
const GROUP_CHAT_ID = -100123;
const UPDATE_ID = 9001;
const MESSAGE_ID = 31;

const privateChat = { id: CHAT_ID, type: 'private' };
const groupChat = { id: GROUP_CHAT_ID, type: 'supergroup' };
const privateSender = { userId: USER_ID, chatId: CHAT_ID, isPrivateChat: true };
const groupSender = { userId: USER_ID, chatId: GROUP_CHAT_ID, isPrivateChat: false };

const updatesFrom = async ({ result }: { result: unknown }): Promise<TelegramUpdate[]> => {
  const { fetch } = createFakeTelegram({ reply: okReply({ result }) });
  const bot = createTelegramBot({ token: BOT_TOKEN, fetch });

  return bot.getUpdates({ offset: null, signal: new AbortController().signal });
};

const messageUpdate = ({ message }: { message: object }) => ({
  update_id: UPDATE_ID,
  message: { message_id: MESSAGE_ID, date: 1, ...message },
});

const callbackUpdate = ({ callbackQuery }: { callbackQuery: object }) => ({
  update_id: UPDATE_ID,
  callback_query: { id: 'q1', from: { id: USER_ID, is_bot: false }, ...callbackQuery },
});

describe('getUpdates mapping', () => {
  it('a private text message becomes kind text', async () => {
    const updates = await updatesFrom({
      result: [
        messageUpdate({
          message: { text: 'hello', from: { id: USER_ID, is_bot: false }, chat: privateChat },
        }),
      ],
    });

    expect(updates).toEqual([
      { updateId: UPDATE_ID, kind: 'text', sender: privateSender, text: 'hello' },
    ]);
  });

  it('a callback query becomes kind button with data and message id', async () => {
    const updates = await updatesFrom({
      result: [
        callbackUpdate({
          callbackQuery: {
            data: 'create:5',
            message: { message_id: MESSAGE_ID, chat: privateChat, text: 'ignored' },
          },
        }),
      ],
    });

    expect(updates).toEqual([
      {
        updateId: UPDATE_ID,
        kind: 'button',
        sender: privateSender,
        data: 'create:5',
        callbackQueryId: 'q1',
        messageId: MESSAGE_ID,
      },
    ]);
  });

  it.each([
    {
      title: 'an edited message',
      update: { update_id: UPDATE_ID, edited_message: { text: 'edited', chat: privateChat } },
      sender: null,
    },
    {
      title: 'a photo',
      update: messageUpdate({
        message: { photo: [{ file_id: 'f' }], from: { id: USER_ID }, chat: privateChat },
      }),
      sender: privateSender,
    },
    {
      title: 'a group message',
      update: messageUpdate({ message: { text: 'hi', from: { id: USER_ID }, chat: groupChat } }),
      sender: groupSender,
    },
    {
      title: 'a button in a group',
      update: callbackUpdate({
        callbackQuery: { data: 'x', message: { message_id: MESSAGE_ID, chat: groupChat } },
      }),
      sender: groupSender,
    },
  ])('$title becomes kind other', async ({ update, sender }) => {
    await expect(updatesFrom({ result: [update] })).resolves.toEqual([
      { updateId: UPDATE_ID, kind: 'other', sender },
    ]);
  });

  it.each([
    {
      title: 'a message',
      update: messageUpdate({ message: { text: 'hi', chat: privateChat } }),
    },
    {
      title: 'a callback query with no message',
      update: callbackUpdate({ callbackQuery: { data: 'x', inline_message_id: 'i1' } }),
    },
  ])('an update missing from is kind other with sender null ($title)', async ({ update }) => {
    await expect(updatesFrom({ result: [update] })).resolves.toEqual([
      { updateId: UPDATE_ID, kind: 'other', sender: null },
    ]);
  });

  it('one malformed update does not fail the batch', async () => {
    const updates = await updatesFrom({
      result: [
        { update_id: UPDATE_ID, message: { text: 42, chat: 'not a chat' } },
        {
          ...messageUpdate({
            message: { text: 'ok', from: { id: USER_ID }, chat: privateChat },
          }),
          update_id: UPDATE_ID + 1,
        },
      ],
    });

    expect(updates).toEqual([
      { updateId: UPDATE_ID, kind: 'other', sender: null },
      { updateId: UPDATE_ID + 1, kind: 'text', sender: privateSender, text: 'ok' },
    ]);
  });

  it('keeps the order of a batch and returns an empty list for no updates', async () => {
    await expect(updatesFrom({ result: [] })).resolves.toEqual([]);

    const updates = await updatesFrom({
      result: [
        { update_id: 3, edited_message: {} },
        { update_id: 1, channel_post: {} },
      ],
    });

    expect(updates.map(({ updateId }) => updateId)).toEqual([3, 1]);
  });
});
