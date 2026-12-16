import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ALIVE_FILE_NAME, ALIVE_INTERVAL_MS } from '../entities/run-constants.ts';

const TEMP_FILE_NAME = `${ALIVE_FILE_NAME}.tmp`;
// Readable by the container's user, which is not the worker's; the directory above is 0755.
const ALIVE_FILE_MODE = 0o644;
const UNKNOWN_ERROR_CODE = 'UNKNOWN';

// Only the code is passed on: an error's message carries the path.
const errorCodeOf = ({ error }: { error: unknown }): string => {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }

  return UNKNOWN_ERROR_CODE;
};

// Synchronous on purpose: the first tick must be on disk before the container starts. A later
// tick that fails is skipped, not thrown: the watchdog is the judge and tolerates twelve missed
// ticks. onError hears of the first such failure, once.
export const startAliveWriter = ({
  dir,
  intervalMs = ALIVE_INTERVAL_MS,
  onError,
}: {
  dir: string;
  intervalMs?: number;
  onError: ({ code }: { code: string }) => void;
}): { stop: () => Promise<void> } => {
  const alivePath = join(dir, ALIVE_FILE_NAME);
  const tempPath = join(dir, TEMP_FILE_NAME);
  let count = 0;
  let reported = false;

  // A disk that stays broken would otherwise log on every tick.
  const reportOnce = ({ error }: { error: unknown }): void => {
    if (reported) {
      return;
    }

    reported = true;
    onError({ code: errorCodeOf({ error }) });
  };

  // A leftover temp file is not worth failing the run, so a failed removal is only reported.
  const removeTempFile = (): void => {
    try {
      rmSync(tempPath, { force: true });
    } catch (error: unknown) {
      reportOnce({ error });
    }
  };

  const writeTick = (): void => {
    try {
      writeFileSync(tempPath, `${count + 1}\n`);
      // writeFileSync's mode is cut by the umask; the mode must be exactly this.
      chmodSync(tempPath, ALIVE_FILE_MODE);
      // A rename is atomic, so the container reads the old counter or the new one, never half.
      renameSync(tempPath, alivePath);
      count += 1;
    } catch (error: unknown) {
      removeTempFile();
      throw error;
    }
  };

  writeTick();

  const timer = setInterval(() => {
    try {
      writeTick();
    } catch (error: unknown) {
      reportOnce({ error });
    }
  }, intervalMs);

  return {
    stop: () => {
      clearInterval(timer);
      removeTempFile();

      return Promise.resolve();
    },
  };
};
