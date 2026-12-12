import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { isAbsolute, sep } from 'node:path';
import type { Readable } from 'node:stream';

import type { RunLogReaderPort } from '../entities/run-log-reader.ts';

// What "there is no such log" looks like; any other error is a real fault and bubbles up as a 500.
const NO_SUCH_LOG_CODES = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'ENXIO']);

// O_NOFOLLOW refuses a symlink at the log path, which the worker never writes. O_NONBLOCK keeps
// the open of a FIFO from waiting for a writer that never comes.
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

const isNoSuchLog = ({ error }: { error: unknown }): boolean =>
  error instanceof Error && NO_SUCH_LOG_CODES.has((error as NodeJS.ErrnoException).code ?? '');

const orNull = async <T>({ task }: { task: () => Promise<T> }): Promise<T | null> => {
  try {
    return await task();
  } catch (error) {
    if (isNoSuchLog({ error })) {
      return null;
    }

    throw error;
  }
};

// The separator is part of the test, so a sibling named `<dir>-evil` is not "inside" `<dir>`.
const isInside = ({ path, directory }: { path: string; directory: string }): boolean =>
  path.startsWith(directory.endsWith(sep) ? directory : `${directory}${sep}`);

// Fstat on the open handle, not on the path: nothing can swap the file between the check and the read.
const streamIfPlainFile = async ({ handle }: { handle: FileHandle }): Promise<Readable | null> => {
  let isPlainFile: boolean;

  try {
    isPlainFile = (await handle.stat()).isFile();
  } catch (error) {
    await handle.close();
    throw error;
  }

  if (!isPlainFile) {
    await handle.close();

    return null;
  }

  return handle.createReadStream();
};

export const createRunLogReader = ({
  workspacesDir,
}: {
  workspacesDir: string | null;
}): RunLogReaderPort => ({
  open: async ({ logPath }) => {
    // A relative path would resolve against whatever directory the server started in.
    if (workspacesDir === null || !isAbsolute(logPath)) {
      return null;
    }

    const [realDirectory, realLog] = await Promise.all([
      orNull({ task: () => realpath(workspacesDir) }),
      orNull({ task: () => realpath(logPath) }),
    ]);

    if (realDirectory === null || realLog === null) {
      return null;
    }

    if (!isInside({ path: realLog, directory: realDirectory })) {
      return null;
    }

    const handle = await orNull({ task: () => open(logPath, OPEN_FLAGS) });

    return handle === null ? null : streamIfPlainFile({ handle });
  },
});
