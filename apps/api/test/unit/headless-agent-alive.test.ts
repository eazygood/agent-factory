import { mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ALIVE_FILE_NAME, ALIVE_INTERVAL_MS } from '../../src/entities/run-constants.ts';
import {
  SLOW_STEP_MS,
  makeControlDir,
  readLine,
  runAgent,
  startAgent,
  stdout,
} from '../support/headless-agent-fixtures.ts';

const FAILING_TICKS = 3;

const counterIn = ({ dir }: { dir: string }): string =>
  readFileSync(join(dir, ALIVE_FILE_NAME), 'utf8');

describe('createHeadlessAgent alive counter', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes the first tick before the container starts and keeps ticking while it runs', async () => {
    const controlPath = makeControlDir();
    const seen: string[] = [];

    await runAgent({
      controlPath,
      container: {
        during: () => {
          seen.push(counterIn({ dir: controlPath }));
          vi.advanceTimersByTime(ALIVE_INTERVAL_MS);
          seen.push(counterIn({ dir: controlPath }));
        },
      },
    });

    expect(seen).toEqual(['1\n', '2\n']);
  });

  it('stops the writer and leaves no temp file once the container has finished', async () => {
    const controlPath = makeControlDir();

    await runAgent({ controlPath, container: {} });
    vi.advanceTimersByTime(ALIVE_INTERVAL_MS * 3);

    expect(counterIn({ dir: controlPath })).toBe('1\n');
    expect(readdirSync(controlPath)).toEqual([ALIVE_FILE_NAME]);
  });

  it('stops the writer when the container cannot be started', async () => {
    const controlPath = makeControlDir();
    const { work } = startAgent({ controlPath, container: { reject: new Error('no docker') } });

    await expect(work).rejects.toThrow('no docker');
    vi.advanceTimersByTime(ALIVE_INTERVAL_MS * 3);

    expect(counterIn({ dir: controlPath })).toBe('1\n');
  });

  it('throws a plain Error, without starting a container, when there is no control path', async () => {
    const { work, runContainer } = startAgent({ controlPath: null, container: {} });

    await expect(work).rejects.toThrow(Error);
    await expect(work).rejects.toThrow(/control/i);
    expect(runContainer).not.toHaveBeenCalled();
  });

  it('throws before the container starts when the first tick cannot be written', async () => {
    const { work, runContainer } = startAgent({
      controlPath: join(makeControlDir(), 'missing'),
      container: {},
    });

    await expect(work).rejects.toThrow(Error);
    expect(runContainer).not.toHaveBeenCalled();
  });

  it('writes one fixed note, with the error code and no path, when later ticks fail', async () => {
    const controlPath = makeControlDir();
    const moved = `${controlPath}-moved`;
    const { work, written } = startAgent({
      controlPath,
      container: {
        during: () => {
          renameSync(controlPath, moved);
          vi.advanceTimersByTime(ALIVE_INTERVAL_MS * FAILING_TICKS);
          renameSync(moved, controlPath);
        },
      },
    });

    await work;

    expect(written).toEqual([
      'Could not write the alive counter (ENOENT); the watchdog may stop the agent',
    ]);
  });

  it('still settles a queued step and returns the outcome when the temp file cannot be removed', async () => {
    const controlPath = makeControlDir();
    let stepFinished = false;
    const { work } = startAgent({
      controlPath,
      container: {
        lines: [stdout({ line: readLine })],
        // A directory where the temp file belongs: removing it fails when the writer stops.
        during: () => {
          mkdirSync(join(controlPath, `${ALIVE_FILE_NAME}.tmp`));
        },
      },
      reportStep: async () => {
        await sleep(SLOW_STEP_MS);
        stepFinished = true;
      },
    });

    await expect(work).resolves.toMatchObject({ status: 'succeeded' });
    expect(stepFinished).toBe(true);
  });
});
