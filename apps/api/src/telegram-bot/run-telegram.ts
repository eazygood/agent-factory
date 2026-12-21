import { SIGINT_DEBOUNCE_MS, SIGINT_EXIT_CODE } from '../entities/run-constants.ts';
import {
  NOTIFICATION_POLL_INTERVAL_MS,
  TELEGRAM_ERROR_BACKOFF_MS,
  TELEGRAM_RETENTION_DAYS,
  TELEGRAM_RETENTION_INTERVAL_MS,
} from '../entities/telegram.ts';
import type { ProcessLock } from '../entities/telegram.ts';
import { telegramDraftManager, telegramManager, telegramUpdateManager } from '../managers/index.ts';
import { createSigintHandler } from '../worker/sigint.ts';
import { runEvery, runUpdateLoop } from './telegram-loops.ts';
import { assertSlugMatchesGithubApp, createTelegramRuntime } from './telegram-runtime.ts';

const { db, ctx, expectedBotLogin, logger, acquireSingleOwnerLock } = createTelegramRuntime({
  env: process.env,
});
const controller = new AbortController();
const { signal } = controller;

// pnpm forwards the terminal's SIGINT as well as delivering its own, so one Ctrl-C arrives
// twice within milliseconds; the debounce keeps that pair from counting as the second Ctrl-C.
const onSignal = createSigintHandler({
  onFirst: () => controller.abort(),
  onSecond: () => process.exit(SIGINT_EXIT_CODE),
  debounceMs: SIGINT_DEBOUNCE_MS,
  now: Date.now,
});

process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

const deleteExpiredRecords = async (): Promise<void> => {
  const updatesDeleted = await telegramUpdateManager.deleteManyOlderThan({
    db,
    days: TELEGRAM_RETENTION_DAYS,
  });
  const draftsDeleted = await telegramDraftManager.deleteManyOlderThan({
    db,
    days: TELEGRAM_RETENTION_DAYS,
  });

  if (updatesDeleted + draftsDeleted > 0) {
    logger.info({ updatesDeleted, draftsDeleted }, 'telegram records past retention deleted');
  }
};

const runBot = async (): Promise<void> => {
  await assertSlugMatchesGithubApp({ ctx, expectedBotLogin });
  await telegramManager.notificationManager.startCursor({ db });

  logger.info({}, 'telegram bot started');

  await Promise.all([
    runUpdateLoop({ db, ctx, signal, backoffMs: TELEGRAM_ERROR_BACKOFF_MS }),
    runEvery({
      taskName: 'notifications',
      intervalMs: NOTIFICATION_POLL_INTERVAL_MS,
      signal,
      logger,
      // A private chat has the same id as its user, and the bot serves that one chat.
      task: () =>
        telegramManager.notificationManager.notifyNewEvents({
          db,
          ctx,
          chatId: ctx.allowedUserId,
        }),
    }),
    runEvery({
      taskName: 'retention',
      intervalMs: TELEGRAM_RETENTION_INTERVAL_MS,
      signal,
      logger,
      task: deleteExpiredRecords,
    }),
  ]);
};

let lock: ProcessLock | null = null;

try {
  lock = await acquireSingleOwnerLock({
    onLost: () => {
      logger.error({}, 'telegram bot lost its lock and is stopping');
      process.exitCode = 1;
      controller.abort();
    },
  });

  if (lock) {
    await runBot();
  } else {
    logger.error({}, 'another telegram bot is already running on this database');
    process.exitCode = 1;
  }
} finally {
  await lock?.release();
  await db.destroy();
}

logger.info({}, 'telegram bot stopped');
