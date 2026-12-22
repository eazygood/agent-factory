import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

import type { Knex } from 'knex';
import { describe, expect, it, vi } from 'vitest';

import { TelegramRequestError } from '../../src/errors/telegram-request-error.ts';
import { runEvery } from '../../src/telegram-bot/telegram-loops.ts';
import {
  OWNER_USER_ID,
  setupUpdateLoop,
  STRANGER_USER_ID,
  updateFrom,
} from '../support/telegram-loop-fixtures.ts';
import { recordingLogger } from '../support/headless-worker-fixtures.ts';

type Task = () => Promise<unknown>;
const TINY_BACKOFF_MS = 1;
const LONG_BACKOFF_MS = 60_000;
const ABORT_AFTER_MS = 20;
const TASK_DURATION_MS = 5;
const SECRET_DETAIL = 'postgres://user:secret-password@host/db';

describe('runUpdateLoop', () => {
  it('the update loop advances the offset past the highest update', async () => {
    const { logger, getUpdates, runLoop, endLoop, offsets } = setupUpdateLoop();
    const strangerUpdates = [6, 9, 7].map((updateId) =>
      updateFrom({ userId: STRANGER_USER_ID, updateId }),
    );

    getUpdates.mockResolvedValueOnce(strangerUpdates).mockImplementationOnce(endLoop);
    await runLoop({ backoffMs: TINY_BACKOFF_MS });

    expect(offsets()).toEqual([null, 10]);
    expect(logger.at('info')).toHaveLength(3);
  });

  it('a getUpdates failure backs off and the loop continues', async () => {
    const backingOff = setupUpdateLoop();

    // It fails after a timer tick, so a loop without a backoff would run many times in 20 ms.
    backingOff.getUpdates.mockImplementation(async () => {
      await sleep(0);
      throw new TelegramRequestError({ method: 'getUpdates', status: 0 });
    });
    setTimeout(() => backingOff.controller.abort(), ABORT_AFTER_MS);
    await backingOff.runLoop({ backoffMs: LONG_BACKOFF_MS });

    expect(backingOff.getUpdates).toHaveBeenCalledOnce();

    const { logger, getUpdates, runLoop, endLoop } = setupUpdateLoop();

    getUpdates.mockRejectedValueOnce(new Error(SECRET_DETAIL)).mockImplementationOnce(endLoop);
    await runLoop({ backoffMs: TINY_BACKOFF_MS });

    expect(getUpdates).toHaveBeenCalledTimes(2);
    expect(logger.at('error')).toEqual([
      { level: 'error', details: { errorName: 'Error' }, message: 'telegram update loop failed' },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(SECRET_DETAIL);
  });

  it('an update that cannot be stored is not confirmed, so Telegram sends it again', async () => {
    const { logger, getUpdates, runLoop, endLoop, offsets } = setupUpdateLoop();
    const brokenDatabase = (() => {
      throw new Error(SECRET_DETAIL);
    }) as unknown as Knex;

    getUpdates
      .mockResolvedValueOnce([updateFrom({ userId: OWNER_USER_ID, updateId: 3 })])
      .mockImplementationOnce(endLoop);
    await runLoop({ backoffMs: TINY_BACKOFF_MS, db: brokenDatabase });

    expect(offsets()).toEqual([null, null]);
    expect(logger.at('error')).toHaveLength(1);
  });

  // An abort cut mid-request is an AbortError, or the adapter's own error while reading the body.
  it('the loop stops when the signal aborts', async () => {
    const abortErrors = [
      new DOMException('aborted', 'AbortError'),
      new TelegramRequestError({ method: 'getUpdates', status: 200, unexpectedResponse: true }),
    ];

    for (const abortError of abortErrors) {
      const { controller, logger, getUpdates, runLoop } = setupUpdateLoop();

      getUpdates.mockImplementation(async ({ signal }) => {
        await once(signal, 'abort');
        throw abortError;
      });
      setTimeout(() => controller.abort(), ABORT_AFTER_MS);
      await runLoop({ backoffMs: LONG_BACKOFF_MS });

      expect(getUpdates).toHaveBeenCalledOnce();
      expect(getUpdates.mock.calls[0]?.[0].signal).toBe(controller.signal);
      expect(logger.entries).toEqual([]);
    }
  });
});

describe('runEvery', () => {
  const setupTask = () => {
    const controller = new AbortController();
    const logger = recordingLogger();
    const run = ({ task, intervalMs = TINY_BACKOFF_MS }: { task: Task; intervalMs?: number }) =>
      runEvery({ taskName: 'notifications', intervalMs, signal: controller.signal, logger, task });

    return { controller, logger, run };
  };

  it('runEvery runs the task each interval and survives a throwing task', async () => {
    const { controller, logger, run } = setupTask();
    const task = vi
      .fn<Task>()
      .mockRejectedValueOnce(new Error(SECRET_DETAIL))
      .mockResolvedValueOnce(1)
      .mockImplementationOnce(() => Promise.resolve(controller.abort()));

    await run({ task });

    expect(task).toHaveBeenCalledTimes(3);
    expect(logger.entries).toEqual([
      {
        level: 'error',
        details: { taskName: 'notifications', errorName: 'Error' },
        message: 'telegram periodic task failed',
      },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(SECRET_DETAIL);
  });

  it('never starts a run while the previous one is still going', async () => {
    const { controller, run } = setupTask();
    const runs = { finished: 0, concurrent: 0, mostConcurrent: 0 };
    const task = async () => {
      runs.concurrent += 1;
      runs.mostConcurrent = Math.max(runs.mostConcurrent, runs.concurrent);
      await sleep(TASK_DURATION_MS);
      runs.concurrent -= 1;
      runs.finished += 1;

      if (runs.finished === 3) {
        controller.abort();
      }
    };

    await run({ task });

    expect(runs).toEqual({ finished: 3, concurrent: 0, mostConcurrent: 1 });
  });

  it('waits the interval between runs and wakes at once when aborted', async () => {
    const { controller, run } = setupTask();
    const task = vi.fn<Task>().mockResolvedValue(undefined);

    setTimeout(() => controller.abort(), ABORT_AFTER_MS);
    await run({ task, intervalMs: LONG_BACKOFF_MS });

    expect(task).toHaveBeenCalledOnce();
  });
});
