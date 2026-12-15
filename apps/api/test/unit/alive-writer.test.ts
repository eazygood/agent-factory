import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startAliveWriter } from '../../src/adapters/alive-writer.ts';
import { ALIVE_FILE_NAME, ALIVE_INTERVAL_MS } from '../../src/entities/run-constants.ts';

const FILE_MODE_MASK = 0o777;
const ALIVE_FILE_MODE = 0o644;
const TIGHT_UMASK = 0o077;
const FAILING_TICKS = 3;

describe('startAliveWriter', () => {
  let dir: string;
  const onError = vi.fn<({ code }: { code: string }) => void>();

  const counter = (): string => readFileSync(join(dir, ALIVE_FILE_NAME), 'utf8');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'alive-writer-'));
    onError.mockClear();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes 1, 2, 3 … and stop leaves no temp file', async () => {
    const writer = startAliveWriter({ dir, onError });

    expect(counter()).toBe('1\n');

    vi.advanceTimersByTime(ALIVE_INTERVAL_MS);
    expect(counter()).toBe('2\n');

    vi.advanceTimersByTime(ALIVE_INTERVAL_MS);
    expect(counter()).toBe('3\n');

    await writer.stop();
    vi.advanceTimersByTime(ALIVE_INTERVAL_MS * 3);

    expect(counter()).toBe('3\n');
    expect(readdirSync(dir)).toEqual([ALIVE_FILE_NAME]);
  });

  it('writes the first tick before the first interval, whatever the interval is', async () => {
    const writer = startAliveWriter({ dir, onError, intervalMs: ALIVE_INTERVAL_MS * 100 });

    expect(counter()).toBe('1\n');
    await writer.stop();
  });

  it('writes the file as 0644 whatever the umask is', async () => {
    const previous = process.umask(TIGHT_UMASK);

    try {
      const writer = startAliveWriter({ dir, onError });

      vi.advanceTimersByTime(ALIVE_INTERVAL_MS);
      await writer.stop();
    } finally {
      process.umask(previous);
    }

    expect(statSync(join(dir, ALIVE_FILE_NAME)).mode & FILE_MODE_MASK).toBe(ALIVE_FILE_MODE);
  });

  it('keeps ticking after a failed write and carries on counting', async () => {
    const writer = startAliveWriter({ dir, onError });
    const moved = `${dir}-moved`;

    renameSync(dir, moved);
    expect(() => vi.advanceTimersByTime(ALIVE_INTERVAL_MS)).not.toThrow();
    renameSync(moved, dir);
    vi.advanceTimersByTime(ALIVE_INTERVAL_MS);

    expect(Number(counter())).toBeGreaterThan(1);
    await writer.stop();
    expect(readdirSync(dir)).toEqual([ALIVE_FILE_NAME]);
  });

  it('throws from the start, leaving no temp file, when the first tick cannot be written', () => {
    // A directory where the file belongs: the temp file is written, then the rename fails.
    mkdirSync(join(dir, ALIVE_FILE_NAME));

    expect(() => startAliveWriter({ dir, onError })).toThrow();
    expect(readdirSync(dir)).toEqual([ALIVE_FILE_NAME]);
  });

  it('throws from the start when the directory does not exist', () => {
    expect(() => startAliveWriter({ dir: join(dir, 'missing'), onError })).toThrow();
  });

  it('reports the first later failure once, by its error code alone and never a path', async () => {
    const writer = startAliveWriter({ dir, onError });
    const moved = `${dir}-moved`;

    renameSync(dir, moved);
    vi.advanceTimersByTime(ALIVE_INTERVAL_MS * FAILING_TICKS);
    renameSync(moved, dir);
    await writer.stop();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({ code: 'ENOENT' });
    expect(JSON.stringify(onError.mock.calls)).not.toContain(dir);
  });

  it('reports nothing while every tick is written', async () => {
    const writer = startAliveWriter({ dir, onError });

    vi.advanceTimersByTime(ALIVE_INTERVAL_MS * FAILING_TICKS);
    await writer.stop();

    expect(onError).not.toHaveBeenCalled();
  });

  it('stop resolves, and reports the cause once, when the temp file cannot be removed', async () => {
    const writer = startAliveWriter({ dir, onError });

    // rmSync without recursive cannot remove a directory, whatever its force flag says.
    mkdirSync(join(dir, `${ALIVE_FILE_NAME}.tmp`));

    await expect(writer.stop()).resolves.toBeUndefined();
    await expect(writer.stop()).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0].code).toMatch(/^[A-Z_]+$/);
    expect(JSON.stringify(onError.mock.calls)).not.toContain(dir);
  });

  it('can be stopped twice', async () => {
    const writer = startAliveWriter({ dir, onError });

    await writer.stop();
    await expect(writer.stop()).resolves.toBeUndefined();
  });
});
