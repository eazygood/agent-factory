import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

const LOG_FILE_NAME = 'run.log';

// A real temporary directory per test, removed afterwards: the run log is about what reaches disk.
export const useRunLogDirectory = () => {
  let directory = '';

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-log-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const logPath = () => join(directory, LOG_FILE_NAME);

  return {
    directory: () => directory,
    logPath,
    readLog: () => readFile(logPath(), 'utf8'),
  };
};
