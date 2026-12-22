import { describe, expect, it } from 'vitest';

import { NOTIFICATION_BATCH_LIMIT } from '../../src/entities/telegram.ts';
import { eventManager, telegramManager, telegramStateManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  insertNotifiableEvent,
  notifyOwner,
  seedNotifiable,
  settledAt,
} from '../support/notification-fixtures.ts';
import { createBotHarness } from '../support/telegram-bot-harness.ts';

const NOTHING_NOTIFIED_YET = 0;
// Inside the default settle window, yet already past by the database clock whatever the host's skew.
const JUST_PAST_MS = 1_000;

describe('telegram notification cursor', () => {
  const db = useMigratedDatabase();

  const startCursor = () => telegramManager.notificationManager.startCursor({ db });
  const readCursor = async () => (await telegramStateManager.findOne({ db })).notifiedEventId;

  // A merged pull request is the simplest event that always produces a message.
  const insertMerged = ({
    ticketId,
    runId,
    createdAt,
  }: {
    ticketId: number;
    runId: number;
    createdAt?: Date;
  }) => insertNotifiableEvent({ db, ticketId, runId, type: 'pull_request_merged', createdAt });

  it('the first start skips history', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });
    const historyId = await insertMerged({ ticketId, runId });

    await startCursor();

    expect(await readCursor()).toBe(historyId);
    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(bot.sent).toEqual([]);

    await insertMerged({ ticketId, runId });

    expect(await notifyOwner({ db, bot })).toBe(1);
  });

  it('a start on an empty table counts as started: the cursor is 0, not unset', async () => {
    const bot = createBotHarness({ db });

    expect(await readCursor()).toBeNull();
    expect(await eventManager.findLatestId({ db })).toBeNull();

    await startCursor();

    expect(await readCursor()).toBe(NOTHING_NOTIFIED_YET);

    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });

    await insertMerged({ ticketId, runId });
    await startCursor();

    expect(await readCursor()).toBe(NOTHING_NOTIFIED_YET);
    expect(await notifyOwner({ db, bot })).toBe(1);
  });

  it('a restart replays nothing', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });

    await startCursor();

    const merged = await insertMerged({ ticketId, runId });

    expect(await notifyOwner({ db, bot })).toBe(1);
    expect(await readCursor()).toBe(merged);

    await startCursor();

    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(bot.sent).toHaveLength(1);
    expect(await readCursor()).toBe(merged);
  });

  it('before the cursor is started nothing is sent', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });

    await insertMerged({ ticketId, runId });

    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(bot.sent).toEqual([]);
    expect(await readCursor()).toBeNull();
  });

  it('an event inside the settle window waits for the next read', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });

    await startCursor();

    const settled = await insertMerged({ ticketId, runId });
    const fresh = await insertMerged({ ticketId, runId, createdAt: new Date() });

    expect(await notifyOwner({ db, bot })).toBe(1);
    expect(await readCursor()).toBe(settled);

    await db(DbTables.Events).where({ id: fresh }).update({ created_at: settledAt() });

    expect(await notifyOwner({ db, bot })).toBe(1);
    expect(await readCursor()).toBe(fresh);
    expect(bot.sent).toHaveLength(2);
  });

  it('settleMs replaces the default window', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });

    await startCursor();
    await insertMerged({ ticketId, runId, createdAt: new Date(Date.now() - JUST_PAST_MS) });

    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(await notifyOwner({ db, bot, settleMs: 0 })).toBe(1);
  });

  it('a failed send still moves the cursor and the next event is still sent', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });
    const delivered: string[] = [];
    let calls = 0;
    const flakyCtx = {
      ...bot.ctx,
      telegram: {
        ...bot.ctx.telegram,
        sendMessage: ({ text }: { text: string }) => {
          calls += 1;

          if (calls === 1) {
            return Promise.reject(new TypeError('telegram said something secret'));
          }

          delivered.push(text);

          return Promise.resolve();
        },
      },
    };

    await startCursor();

    const failedSend = await insertMerged({ ticketId, runId });
    const laterSend = await insertMerged({ ticketId, runId });

    expect(await notifyOwner({ db, bot: { ctx: flakyCtx } })).toBe(1);
    expect(delivered).toHaveLength(1);
    expect(await readCursor()).toBe(laterSend);
    expect(bot.logger.at('error').map(({ details }) => details)).toEqual([
      { eventId: failedSend, errorName: 'TypeError' },
    ]);
    expect(JSON.stringify(bot.logger.entries)).not.toContain('secret');
    expect(await notifyOwner({ db, bot })).toBe(0);
  });

  it('a batch ends at the last event it read, and the rest is read next', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = createBotHarness({ db });
    const ids: number[] = [];

    await startCursor();

    for (let count = 0; count <= NOTIFICATION_BATCH_LIMIT; count += 1) {
      ids.push(await insertMerged({ ticketId, runId }));
    }

    expect(await notifyOwner({ db, bot })).toBe(NOTIFICATION_BATCH_LIMIT);
    expect(await readCursor()).toBe(ids[NOTIFICATION_BATCH_LIMIT - 1]);
    expect(await notifyOwner({ db, bot })).toBe(1);
    expect(await readCursor()).toBe(ids[NOTIFICATION_BATCH_LIMIT]);
  });

  it('events that send nothing still move the cursor past them', async () => {
    const { ticketId, runId } = await seedNotifiable({
      db,
      stage: 'review',
      runStatus: 'succeeded',
    });
    const bot = createBotHarness({ db });

    await startCursor();

    const finished = await insertNotifiableEvent({ db, ticketId, runId });

    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(await readCursor()).toBe(finished);
  });
});
