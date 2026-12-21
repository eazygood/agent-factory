import { setTimeout as sleep } from 'node:timers/promises';

import type { Knex } from 'knex';

import type { TelegramContext } from '../entities/telegram.ts';
import { telegramManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';

// An abort wakes the wait early and is not an error: the caller reads the signal afterwards.
const waitUnlessAborted = ({ ms, signal }: { ms: number; signal: AbortSignal }): Promise<void> =>
  sleep(ms, undefined, { signal }).catch(() => undefined);

// An abort never cuts a handler already running, so the batch in flight is finished and the
// loop stops after it.
export const runUpdateLoop = async ({
  db,
  ctx,
  signal,
  backoffMs,
}: {
  db: Knex;
  ctx: TelegramContext;
  signal: AbortSignal;
  backoffMs: number;
}): Promise<void> => {
  // Kept in memory only: after a restart Telegram sends again what was never confirmed, and the
  // stored update ids skip what was already handled.
  let offset: number | null = null;

  while (!signal.aborted) {
    try {
      const updates = await ctx.telegram.getUpdates({ offset, signal });

      for (const update of updates) {
        await telegramManager.updateRouterManager.handleUpdate({ db, ctx, update });
        offset = Math.max(offset ?? 0, update.updateId + 1);
      }
    } catch (error) {
      // An abort can surface as any error, depending on where the request was cut, so the
      // signal decides, never the error's class.
      if (signal.aborted) {
        return;
      }

      ctx.log.error(telegramManager.errorDetailsOf({ error }), 'telegram update loop failed');
      await waitUnlessAborted({ ms: backoffMs, signal });
    }
  }
};

// The next run starts one interval after the last one ended, never while it is still going: two
// notification runs at once would send the same message twice.
export const runEvery = async ({
  taskName,
  intervalMs,
  signal,
  logger,
  task,
}: {
  taskName: string;
  intervalMs: number;
  signal: AbortSignal;
  logger: Logger;
  task: () => Promise<unknown>;
}): Promise<void> => {
  while (!signal.aborted) {
    try {
      await task();
    } catch (error) {
      logger.error(
        { taskName, ...telegramManager.errorDetailsOf({ error }) },
        'telegram periodic task failed',
      );
    }

    await waitUnlessAborted({ ms: intervalMs, signal });
  }
};
