import { describe, expect, it, vi } from 'vitest';

import { TelegramRequestError } from '../../src/errors/telegram-request-error.ts';
import { runEvery } from '../../src/telegram-bot/telegram-loops.ts';
import { recordingLogger } from '../support/headless-worker-fixtures.ts';
import { setupUpdateLoop } from '../support/telegram-loop-fixtures.ts';

const TINY_BACKOFF_MS = 1;
const CONFLICT_STATUS = 409;
const SECRET_DETAIL = 'postgres://user:secret-password@host/db';

describe('what the Telegram loops log about a failure', () => {
  // A 409 is a second bot polling the same token, a 401 a bad one: the log must tell them apart.
  it('the update loop logs a Telegram failure by method and status, a plain error by name', async () => {
    const { logger, getUpdates, runLoop, endLoop } = setupUpdateLoop();
    const conflict = new TelegramRequestError({
      method: 'getUpdates',
      status: CONFLICT_STATUS,
      telegramErrorCode: CONFLICT_STATUS,
    });

    getUpdates
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(new Error(SECRET_DETAIL))
      .mockImplementationOnce(endLoop);
    await runLoop({ backoffMs: TINY_BACKOFF_MS });

    expect(logger.at('error').map(({ details }) => details)).toEqual([
      { errorName: 'TelegramRequestError', method: 'getUpdates', status: CONFLICT_STATUS },
      { errorName: 'Error' },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(SECRET_DETAIL);
  });

  it('a periodic task logs a Telegram failure by method and status beside its name', async () => {
    const controller = new AbortController();
    const logger = recordingLogger();
    const task = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new TelegramRequestError({ method: 'sendMessage', status: 0 }))
      .mockImplementationOnce(() => Promise.resolve(controller.abort()));

    await runEvery({
      taskName: 'notifications',
      intervalMs: TINY_BACKOFF_MS,
      signal: controller.signal,
      logger,
      task,
    });

    expect(logger.at('error').map(({ details }) => details)).toEqual([
      {
        taskName: 'notifications',
        errorName: 'TelegramRequestError',
        method: 'sendMessage',
        status: 0,
      },
    ]);
  });
});
