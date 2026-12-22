import type { Knex } from 'knex';

import {
  HTTP_TOO_MANY_REQUESTS,
  NOTIFICATION_BATCH_LIMIT,
  NOTIFICATION_GIVE_UP_MS,
  NOTIFICATION_SETTLE_MS,
} from '../../entities/telegram.ts';
import type { TelegramContext } from '../../entities/telegram.ts';
import { NOTIFIED_EVENT_TYPES } from '../../entities/telegram-notification-messages.ts';
import type { TicketEvent } from '../../entities/event.ts';
import { NO_RESPONSE_STATUS, TelegramRequestError } from '../../errors/telegram-request-error.ts';
import * as eventManager from '../event-manager.ts';
import * as telegramStateManager from '../telegram-state-manager.ts';
import { errorNameOf } from './error-name.ts';
import { buildNotification } from './notification-text.ts';

// Only a cursor that was never set is written. An event under 10 s old at the first start is
// skipped on purpose: the settle window would hold it, and a first start tells nothing of history.
export const startCursor = async ({ db }: { db: Knex }): Promise<void> => {
  const { notifiedEventId } = await telegramStateManager.findOne({ db });

  if (notifiedEventId !== null) {
    return;
  }

  const latestEventId = await eventManager.findLatestId({ db });

  await telegramStateManager.updateOne({ db, patch: { notifiedEventId: latestEventId ?? 0 } });
};

type SendOutcome = 'sent' | 'skipped' | 'retry_later';

const isPastGiveUp = ({ event }: { event: TicketEvent }): boolean =>
  Date.now() - event.createdAt.getTime() >= NOTIFICATION_GIVE_UP_MS;

// A failed send is logged and skipped: retrying it could repeat a message Telegram did accept. A 429
// (refused) and no answer at all (network down) go again, the second only while the event is young,
// so a fault that never clears cannot hold back every notification behind it.
const sendQuietly = async ({
  ctx,
  chatId,
  event,
  notification,
}: {
  ctx: TelegramContext;
  chatId: number;
  event: TicketEvent;
  notification: { text: string; buttons?: { text: string; data: string }[][] };
}): Promise<SendOutcome> => {
  try {
    await ctx.telegram.sendMessage({ chatId, ...notification });

    return 'sent';
  } catch (error) {
    if (error instanceof TelegramRequestError && error.status === HTTP_TOO_MANY_REQUESTS) {
      ctx.log.warn({ eventId: event.id }, 'telegram notification rate limited, will retry');

      return 'retry_later';
    }

    if (
      error instanceof TelegramRequestError &&
      error.status === NO_RESPONSE_STATUS &&
      !isPastGiveUp({ event })
    ) {
      ctx.log.warn({ eventId: event.id }, 'telegram not reachable, notification will retry');

      return 'retry_later';
    }

    ctx.log.error(
      { eventId: event.id, errorName: errorNameOf({ error }) },
      'telegram notification not sent',
    );

    return 'skipped';
  }
};

// A throw here is usually a database blip, so it bubbles and the cursor stays for the next tick.
// An event that still throws after NOTIFICATION_GIVE_UP_MS is skipped, or it would block every
// notification behind it.
const buildOrGiveUp = async ({
  db,
  ctx,
  event,
}: {
  db: Knex;
  ctx: TelegramContext;
  event: TicketEvent;
}) => {
  try {
    return await buildNotification({ db, ctx, event });
  } catch (error) {
    if (!isPastGiveUp({ event })) {
      throw error;
    }

    ctx.log.error(
      { eventId: event.id, errorName: errorNameOf({ error }) },
      'telegram notification skipped, it could not be built',
    );

    return null;
  }
};

// Returns how many messages were sent. The cursor moves to each event after its send attempt, so
// a crash between two events repeats at most the one in flight. A send that is retried (see
// sendQuietly) stops the batch, and the next run starts at the same event.
export const notifyNewEvents = async ({
  db,
  ctx,
  chatId,
  settleMs = NOTIFICATION_SETTLE_MS,
}: {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  settleMs?: number | undefined;
}): Promise<number> => {
  const { notifiedEventId } = await telegramStateManager.findOne({ db });

  if (notifiedEventId === null) {
    return 0;
  }

  const events = await eventManager.findManyAfterId({
    db,
    afterId: notifiedEventId,
    types: NOTIFIED_EVENT_TYPES,
    settledMs: settleMs,
    limit: NOTIFICATION_BATCH_LIMIT,
  });
  let sentCount = 0;

  for (const event of events) {
    const notification = await buildOrGiveUp({ db, ctx, event });
    const outcome: SendOutcome =
      notification === null ? 'skipped' : await sendQuietly({ ctx, chatId, event, notification });

    if (outcome === 'retry_later') {
      break;
    }

    sentCount += outcome === 'sent' ? 1 : 0;
    await telegramStateManager.updateOne({ db, patch: { notifiedEventId: event.id } });
  }

  return sentCount;
};
