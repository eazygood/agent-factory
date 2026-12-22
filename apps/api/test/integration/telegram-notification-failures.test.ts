import { describe, expect, it } from 'vitest';

import { HTTP_TOO_MANY_REQUESTS, NOTIFICATION_GIVE_UP_MS } from '../../src/entities/telegram.ts';
import {
  NO_RESPONSE_STATUS,
  TelegramRequestError,
} from '../../src/errors/telegram-request-error.ts';
import { telegramManager, telegramStateManager } from '../../src/managers/index.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  insertNotifiableEvent,
  notifyOwner,
  seedNotifiable,
} from '../support/notification-fixtures.ts';
import { createBotHarness, DASHBOARD_URL } from '../support/telegram-bot-harness.ts';
import type { BotHarness } from '../support/telegram-bot-harness.ts';

const HTTP_FORBIDDEN = 403;
const SECRET = 'a secret from the failure';
const PAST_GIVE_UP_MS = NOTIFICATION_GIVE_UP_MS + 1_000;

describe('telegram notification failures', () => {
  const db = useMigratedDatabase();

  const readCursor = async () => (await telegramStateManager.findOne({ db })).notifiedEventId;

  const setup = async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });

    await telegramManager.notificationManager.startCursor({ db });

    const cursorAtStart = await readCursor();

    // A merged pull request is the simplest event that always produces a message.
    const insertMerged = ({ createdAt }: { createdAt?: Date } = {}) =>
      insertNotifiableEvent({ db, ticketId, runId, type: 'pull_request_merged', createdAt });

    return { bot, insertMerged, cursorAtStart };
  };

  // A context whose dashboard link cannot be read: building the message fails, sending never starts.
  // `failures` is how many builds fail before the link reads again.
  const failingBuilds = ({ bot, failures }: { bot: BotHarness; failures: number }) => {
    let remaining = failures;

    return {
      ...bot.ctx,
      get dashboardUrl(): string | null {
        if (remaining > 0) {
          remaining -= 1;

          throw new TypeError(SECRET);
        }

        return DASHBOARD_URL;
      },
    };
  };

  it('a 429 keeps the cursor and stops the batch, and the next run sends both', async () => {
    const { bot, insertMerged, cursorAtStart } = await setup();
    const first = await insertMerged();
    const second = await insertMerged();

    bot.failNextSend({
      error: new TelegramRequestError({ method: 'sendMessage', status: HTTP_TOO_MANY_REQUESTS }),
    });

    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(await readCursor()).toBe(cursorAtStart);
    expect(bot.sent).toEqual([]);
    expect(bot.logger.at('warn').map(({ details }) => details)).toEqual([{ eventId: first }]);
    expect(bot.logger.at('error')).toEqual([]);

    expect(await notifyOwner({ db, bot })).toBe(2);
    expect(await readCursor()).toBe(second);
    expect(bot.sent).toHaveLength(2);
  });

  it('a send that got no answer keeps the cursor and stops the batch, and the next run sends both', async () => {
    const { bot, insertMerged, cursorAtStart } = await setup();
    const first = await insertMerged();
    const second = await insertMerged();

    bot.failNextSend({
      error: new TelegramRequestError({ method: 'sendMessage', status: NO_RESPONSE_STATUS }),
    });

    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(await readCursor()).toBe(cursorAtStart);
    expect(bot.sent).toEqual([]);
    expect(bot.logger.at('warn').map(({ details }) => details)).toEqual([{ eventId: first }]);
    expect(bot.logger.at('error')).toEqual([]);

    expect(await notifyOwner({ db, bot })).toBe(2);
    expect(await readCursor()).toBe(second);
  });

  it('a send that got no answer for ten minutes is skipped, and the next event is sent', async () => {
    const { bot, insertMerged } = await setup();
    const stale = await insertMerged({ createdAt: new Date(Date.now() - PAST_GIVE_UP_MS) });
    const later = await insertMerged();

    bot.failNextSend({
      error: new TelegramRequestError({ method: 'sendMessage', status: NO_RESPONSE_STATUS }),
    });

    expect(await notifyOwner({ db, bot })).toBe(1);
    expect(await readCursor()).toBe(later);
    expect(bot.logger.at('error').map(({ details }) => details)).toEqual([
      { eventId: stale, errorName: 'TelegramRequestError' },
    ]);
  });

  it('any other Telegram refusal is skipped, so a message Telegram may have taken is not repeated', async () => {
    const { bot, insertMerged } = await setup();
    const refused = await insertMerged();
    const later = await insertMerged();

    bot.failNextSend({
      error: new TelegramRequestError({ method: 'sendMessage', status: HTTP_FORBIDDEN }),
    });

    expect(await notifyOwner({ db, bot })).toBe(1);
    expect(await readCursor()).toBe(later);
    expect(bot.logger.at('error').map(({ details }) => details)).toEqual([
      { eventId: refused, errorName: 'TelegramRequestError' },
    ]);
  });

  it('an event that cannot be built yet bubbles and keeps the cursor', async () => {
    const { bot, insertMerged, cursorAtStart } = await setup();

    await insertMerged();

    const ctx = failingBuilds({ bot, failures: 1 });

    await expect(notifyOwner({ db, bot: { ctx } })).rejects.toThrow(SECRET);
    expect(await readCursor()).toBe(cursorAtStart);
    expect(await notifyOwner({ db, bot: { ctx } })).toBe(1);
  });

  it('an event that could not be built for ten minutes is skipped, and the next one is sent', async () => {
    const { bot, insertMerged } = await setup();
    const poison = await insertMerged({ createdAt: new Date(Date.now() - PAST_GIVE_UP_MS) });
    const later = await insertMerged();
    const ctx = failingBuilds({ bot, failures: 1 });

    expect(await notifyOwner({ db, bot: { ctx } })).toBe(1);
    expect(await readCursor()).toBe(later);
    expect(bot.logger.at('error').map(({ details }) => details)).toEqual([
      { eventId: poison, errorName: 'TypeError' },
    ]);
    expect(JSON.stringify(bot.logger.entries)).not.toContain(SECRET);
  });
});
