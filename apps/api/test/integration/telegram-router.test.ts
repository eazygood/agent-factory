import { describe, expect, it } from 'vitest';

import {
  DRAFT_PREVIEW_BODY_MAX_LENGTH,
  ISSUE_TITLE_MAX_LENGTH,
} from '../../src/entities/telegram.ts';
import { BUTTON_LABELS, TELEGRAM_REPLIES } from '../../src/entities/telegram-messages.ts';
import { TelegramRequestError } from '../../src/errors/telegram-request-error.ts';
import { telegramDraftManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countRows } from '../support/db-reads.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CONFIG_REPO, seedConfigRepo } from '../support/repo-config-fixtures.ts';
import {
  createBotHarness,
  GROUP_CHAT_ID,
  OWNER,
  OWNER_USER_ID,
  STRANGER_USER_ID,
} from '../support/telegram-bot-harness.ts';

const STRANGER = { userId: STRANGER_USER_ID, chatId: STRANGER_USER_ID, isPrivateChat: true };
const OWNER_IN_A_GROUP = { userId: OWNER_USER_ID, chatId: GROUP_CHAT_ID, isPrivateChat: false };
// Typed in another case than GitHub stores it: the match must ignore case.
const DEFAULT_REPO = { owner: 'Factory-Owner', name: 'GAMMA' };
const REDELIVERED_UPDATE_ID = 77;
const PAST_PREVIEW_LENGTH = 400;
const NULL_SENDER_UPDATE_ID = 500;
const OTHER_UPDATE_ID = 40;
const ANSWER_REFUSED = 400;

describe('telegram update router', () => {
  const db = useMigratedDatabase();

  const setup = async () => {
    const repo = await seedConfigRepo({ db });

    return { repo, bot: createBotHarness({ db, defaultRepo: DEFAULT_REPO }) };
  };

  it('a stranger gets no reply and nothing is stored', async () => {
    const { bot } = await setup();

    await bot.sendText({ text: 'Add retries' });
    const draftData = bot.lastButtonData()[0]!;
    const repliesBefore = bot.sent.length;
    const storedBefore = await countRows({ db, table: DbTables.TelegramUpdates });

    await bot.sendText({ text: 'Delete everything', sender: STRANGER });
    await bot.press({ data: draftData, sender: STRANGER });
    await bot.handle({ update: { updateId: NULL_SENDER_UPDATE_ID, kind: 'other', sender: null } });

    expect(bot.sent).toHaveLength(repliesBefore);
    expect(bot.answered).toEqual([]);
    expect(bot.mints).toEqual([]);
    expect(bot.issues).toEqual([]);
    expect(await countRows({ db, table: DbTables.TelegramUpdates })).toBe(storedBefore);
    expect(await countRows({ db, table: DbTables.TelegramDrafts })).toBe(1);
    expect(bot.logger.at('info').map(({ details }) => details)).toEqual([
      { updateId: 2, userId: STRANGER_USER_ID, chatId: STRANGER_USER_ID },
      { updateId: 3, userId: STRANGER_USER_ID, chatId: STRANGER_USER_ID },
      { updateId: NULL_SENDER_UPDATE_ID, userId: null, chatId: null },
    ]);
  });

  it('a group message from the owner is ignored', async () => {
    const { bot } = await setup();

    await bot.sendText({ text: 'Add retries', sender: OWNER_IN_A_GROUP });

    expect(bot.sent).toEqual([]);
    expect(await countRows({ db, table: DbTables.TelegramUpdates })).toBe(0);
    expect(await countRows({ db, table: DbTables.TelegramDrafts })).toBe(0);
  });

  it('a redelivered update is handled once', async () => {
    const { bot } = await setup();

    await bot.sendText({ text: 'Add retries', updateId: REDELIVERED_UPDATE_ID });
    await bot.sendText({ text: 'Add retries', updateId: REDELIVERED_UPDATE_ID });

    expect(bot.sent).toHaveLength(1);
    expect(await countRows({ db, table: DbTables.TelegramDrafts })).toBe(1);
  });

  it('a message from the owner sends a preview with Create and Cancel', async () => {
    const { repo, bot } = await setup();
    const body = `${'b'.repeat(DRAFT_PREVIEW_BODY_MAX_LENGTH)}${'c'.repeat(PAST_PREVIEW_LENGTH)}`;

    await bot.sendText({ text: `\n Add retries \n\n${body}\n` });

    const preview = bot.lastReply()!;
    const draft = await telegramDraftManager.findOne({ db, draftId: 1 });

    expect(Object.keys(preview).toSorted()).toEqual(['buttons', 'chatId', 'text']);
    expect(preview.chatId).toBe(OWNER.chatId);
    expect(preview.text).toContain(`${CONFIG_REPO.owner}/${CONFIG_REPO.name}`);
    expect(preview.text).toContain('Add retries');
    expect(preview.text).toContain('b'.repeat(DRAFT_PREVIEW_BODY_MAX_LENGTH));
    expect(preview.text).not.toContain('bc');
    expect(preview.buttons).toEqual([
      [
        { text: BUTTON_LABELS.createIssue, data: 'create:1' },
        { text: BUTTON_LABELS.cancel, data: 'cancel:1' },
      ],
    ]);
    expect(draft).toMatchObject({ repoId: repo.id, title: 'Add retries', body, status: 'pending' });
  });

  it('with no repository chosen a message asks for /repo and stores no draft', async () => {
    await seedConfigRepo({ db });
    const bot = createBotHarness({ db });

    await bot.sendText({ text: 'Add retries' });

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: TELEGRAM_REPLIES.chooseRepo });
    expect(await countRows({ db, table: DbTables.TelegramDrafts })).toBe(0);
  });

  it('issue text that cannot become an issue is refused without a draft', async () => {
    const { bot } = await setup();

    await bot.sendText({ text: '  \n  ' });
    await bot.sendText({ text: 'a'.repeat(ISSUE_TITLE_MAX_LENGTH + 1) });

    expect(bot.sent.map(({ text }) => text)).toEqual([
      TELEGRAM_REPLIES.emptyIssueText,
      TELEGRAM_REPLIES.titleTooLong,
    ]);
    expect(await countRows({ db, table: DbTables.TelegramDrafts })).toBe(0);
  });

  it('commands other than /repo and /status, and other updates, get help', async () => {
    const { bot } = await setup();

    await bot.sendText({ text: '/help' });
    await bot.sendText({ text: '/start' });
    await bot.sendText({ text: '/HELP@factory_bot' });
    await bot.handle({ update: { updateId: OTHER_UPDATE_ID, kind: 'other', sender: OWNER } });

    expect(new Set(bot.sent.map(({ text }) => text))).toEqual(new Set([TELEGRAM_REPLIES.help]));
    expect(bot.sent).toHaveLength(['/help', '/start', '/HELP@factory_bot', 'other'].length);
  });

  it('an unknown button, or one for a draft that is gone, says no longer available', async () => {
    const { bot } = await setup();

    const presses = ['x:1', 'create:999', 'build:1'];

    for (const data of presses) {
      await bot.press({ data });
    }

    expect(bot.answered).toHaveLength(presses.length);
    expect(bot.sent.map(({ text }) => text)).toEqual(
      presses.map(() => TELEGRAM_REPLIES.noLongerAvailable),
    );
    expect(bot.mints).toEqual([]);
  });

  it('a handler error replies Something went wrong and the next update is still handled', async () => {
    const { bot } = await setup();

    bot.failNextSend({ error: new TypeError('telegram said something secret') });
    await bot.press({ data: 'create:1' });
    await bot.sendText({ text: 'Add retries' });

    expect(bot.sent[0]).toEqual({
      chatId: OWNER.chatId,
      text: TELEGRAM_REPLIES.somethingWentWrong,
    });
    expect(bot.lastButtonData()).toEqual(['create:1', 'cancel:1']);
    expect(bot.logger.at('error').map(({ details }) => details)).toEqual([
      { updateId: 1, errorName: 'TypeError' },
    ]);
    expect(JSON.stringify(bot.logger.entries)).not.toContain('secret');
  });

  it('a button answer Telegram refuses is logged and the press still runs', async () => {
    const { bot } = await setup();

    await bot.sendText({ text: 'Add retries' });
    bot.failNextAnswer({
      error: new TelegramRequestError({ method: 'answerCallbackQuery', status: ANSWER_REFUSED }),
    });
    await bot.press({ data: 'cancel:1' });

    expect(bot.answered).toEqual([]);
    expect((await telegramDraftManager.findOne({ db, draftId: 1 }))?.status).toBe('cancelled');
    expect(bot.logger.at('warn').map(({ details }) => details)).toEqual([
      {
        updateId: 2,
        errorName: 'TelegramRequestError',
        method: 'answerCallbackQuery',
        status: ANSWER_REFUSED,
      },
    ]);
    expect(bot.logger.at('error')).toEqual([]);
  });
});
