import { setTimeout as sleep } from 'node:timers/promises';

import type { Logger } from '../types.ts';

// An abort wakes the idle sleep early; it never cuts a workNext already running, so a run
// in flight always reaches its final state before the loop returns.
export const runWorkerLoop = async ({
  workNext,
  pollIntervalMs,
  signal,
  logger,
}: {
  workNext: () => Promise<boolean>;
  pollIntervalMs: number;
  signal: AbortSignal;
  logger: Logger;
}): Promise<void> => {
  while (!signal.aborted) {
    const didWork = await workNext().catch((error: unknown) => {
      logger.error({ err: error }, 'worker poll failed');

      return false;
    });

    if (!didWork && !signal.aborted) {
      await sleep(pollIntervalMs, undefined, { signal }).catch(() => undefined);
    }
  }
};
