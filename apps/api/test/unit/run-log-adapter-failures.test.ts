import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type * as FsPromises from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRunLog } from '../../src/adapters/run-log-adapter.ts';
import { useRunLogDirectory } from '../support/run-log-directory.ts';

const mocks = vi.hoisted(() => ({ openHook: null as null | ((handle: FileHandle) => void) }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();

  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const handle = await actual.open(...args);

      mocks.openHook?.(handle);

      return handle;
    },
  };
});

const DISK_ERROR_TEXT = 'ENOSPC: disk-error-text-that-must-not-be-logged';
const SUCCESSFUL_WRITES = 2;

const { directory, logPath } = useRunLogDirectory();

afterEach(() => {
  mocks.openHook = null;
});

describe('createRunLog when the disk fails', () => {
  it('survives a log path whose parent is a regular file', async () => {
    const blocker = join(directory(), 'blocker');

    await writeFile(blocker, 'not a directory');

    const log = createRunLog({ path: join(blocker, 'sub', 'run.log') });

    expect(() => {
      log.addSecret('s3cret');
      log.write('first');
      log.write('second');
    }).not.toThrow();
    await expect(log.close()).resolves.toBeUndefined();
    expect(await readFile(blocker, 'utf8')).toBe('not a directory');
  });

  it('survives a log path that is a directory', async () => {
    const path = join(directory(), 'taken');

    await mkdir(path);

    const log = createRunLog({ path });

    expect(() => log.write('first')).not.toThrow();
    await expect(log.close()).resolves.toBeUndefined();
  });

  it('keeps what was written, drops later writes and still closes', async () => {
    const path = logPath();
    let appendFile = vi.fn<FileHandle['appendFile']>();
    let close = vi.fn<FileHandle['close']>();

    mocks.openHook = (handle) => {
      const realAppend = handle.appendFile.bind(handle);
      const realClose = handle.close.bind(handle);

      appendFile = vi.fn<FileHandle['appendFile']>(async (data, options) => {
        if (appendFile.mock.calls.length > SUCCESSFUL_WRITES) {
          throw new Error(DISK_ERROR_TEXT);
        }

        return realAppend(data, options);
      });
      close = vi.fn<FileHandle['close']>(() => realClose());
      handle.appendFile = appendFile;
      handle.close = close;
    };

    const log = createRunLog({ path });

    log.write('one');
    log.write('two');
    log.write('three fails');
    log.write('four is dropped');
    log.write('five is dropped');
    await expect(log.close()).resolves.toBeUndefined();

    expect(await readFile(path, 'utf8')).toBe('one\ntwo\n');
    expect(await readFile(path, 'utf8')).not.toContain(DISK_ERROR_TEXT);
    expect(appendFile).toHaveBeenCalledTimes(SUCCESSFUL_WRITES + 1);
    expect(close).toHaveBeenCalledOnce();
  });

  it('resolves close even when closing the file fails', async () => {
    const path = logPath();

    mocks.openHook = (handle) => {
      const realClose = handle.close.bind(handle);

      handle.close = async () => {
        await realClose();
        throw new Error(DISK_ERROR_TEXT);
      };
    };

    const log = createRunLog({ path });

    log.write('kept');
    await expect(log.close()).resolves.toBeUndefined();
    await expect(log.close()).resolves.toBeUndefined();
    expect(await readFile(path, 'utf8')).toBe('kept\n');
  });
});
