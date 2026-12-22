import type { Logger } from '../types.ts';

// Without the lock a second bot may be running, and both would send every notification. The
// non-zero exit code lets a supervisor that restarts on failure bring this one back.
export const createLockLostHandler =
  ({ controller, logger }: { controller: AbortController; logger: Logger }) =>
  (): void => {
    logger.error({}, 'telegram bot lost its lock and is stopping');
    process.exitCode = 1;
    controller.abort();
  };
