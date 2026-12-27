import { writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  KILLED_EXIT_CODE,
  MS_PER_SECOND,
  STALE_SECONDS,
  TEST_TIMEOUT_MS,
  USAGE_EXIT_CODE,
  useWatchdogHarness,
} from '../support/watchdog-harness.ts';
import type { WatchdogRun } from '../support/watchdog-harness.ts';

const CHILD_EXIT_CODE = 7;
// The longest a kill may take: the stale ticks plus a tick of slack. Well under the 5 s grace, so
// a pass cannot come from the KILL that follows an ignored TERM.
const KILL_SLACK_MS = 2_500;

describe('agent-watchdog', { timeout: TEST_TIMEOUT_MS }, () => {
  const harness = useWatchdogHarness();

  const expectKilledAfterStale = ({ run }: { run: WatchdogRun }): void => {
    expect(run.exitCode).toBe(KILLED_EXIT_CODE);
    expect(run.elapsedMs).toBeGreaterThanOrEqual(STALE_SECONDS * MS_PER_SECOND);
    expect(run.elapsedMs).toBeLessThan((STALE_SECONDS + 1) * MS_PER_SECOND + KILL_SLACK_MS);
  };

  it('kills the child when the counter stops changing', async () => {
    writeFileSync(harness.aliveFile, '1\n');

    const run = await harness.watchdog();

    expectKilledAfterStale({ run });
    expect(run.stderr).toContain('agent-watchdog');
  });

  it('keeps a child alive while the counter changes and returns its exit code', async () => {
    harness.bumpEvery500Ms();

    const run = await harness.watchdog({
      command: ['sh', '-c', `sleep 3; exit ${CHILD_EXIT_CODE}`],
    });

    expect(run.exitCode).toBe(CHILD_EXIT_CODE);
    expect(run.elapsedMs).toBeGreaterThanOrEqual(3 * MS_PER_SECOND);
  });

  it('passes its own stdin on to the command', async () => {
    harness.bumpEvery500Ms();

    const run = await harness.watchdog({ command: ['sh', '-c', 'cat >&2'], stdin: 'the prompt' });

    expect(run.stderr).toContain('the prompt');
    expect(run.exitCode).toBe(0);
  });

  it('kills at the hard limit even while the counter changes', async () => {
    const hardLimitSeconds = 3;

    harness.bumpEvery500Ms();

    const run = await harness.watchdog({ hard: hardLimitSeconds });

    expect(run.exitCode).toBe(KILLED_EXIT_CODE);
    expect(run.elapsedMs).toBeGreaterThanOrEqual(hardLimitSeconds * MS_PER_SECOND);
    expect(run.elapsedMs).toBeLessThan((hardLimitSeconds + 1) * MS_PER_SECOND + KILL_SLACK_MS);
  });

  it('a missing alive file counts as unchanged', async () => {
    expectKilledAfterStale({ run: await harness.watchdog() });
  });

  it('an empty alive file counts as unchanged', async () => {
    writeFileSync(harness.aliveFile, '');

    expectKilledAfterStale({ run: await harness.watchdog() });
  });

  it('refuses arguments it cannot read, without running anything', async () => {
    const { aliveFile } = harness;
    const notANumber = await harness.watchdog({ args: ['soon', '30', aliveFile, '--', 'true'] });
    const noSeparator = await harness.watchdog({ args: ['2', '30', aliveFile, 'true'] });
    const noCommand = await harness.watchdog({ args: ['2', '30', aliveFile, '--'] });

    expect([notANumber, noSeparator, noCommand].map(({ exitCode }) => exitCode)).toEqual([
      USAGE_EXIT_CODE,
      USAGE_EXIT_CODE,
      USAGE_EXIT_CODE,
    ]);
    expect(notANumber.stderr).toContain('usage');
  });
});
