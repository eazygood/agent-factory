import { rmSync, writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  KILLED_EXIT_CODE,
  MS_PER_SECOND,
  STARTED_MARKER,
  TEST_TIMEOUT_MS,
  useWatchdogHarness,
} from '../support/watchdog-harness.ts';

const GRACE_SECONDS = 5;
const STALE_SECONDS = 4;
const COUNTER = '1\n';
const ANNOUNCING_SLEEP = ['sh', '-c', `echo ${STARTED_MARKER} >&2; exec sleep 30`];
// An ignored signal stays ignored through exec, so the sleep itself shrugs off TERM.
const TERM_IGNORING_SLEEP = ['sh', '-c', 'trap "" TERM; exec sleep 30'];
// The watchdog's ticks fall about 1, 2, 3 ... seconds after the command announces itself. The
// counter is blanked after tick 1 has remembered it, and restored before tick 4.
const BLANKED_AFTER_MS = 2_000;
const RESTORED_AFTER_MS = 3_500;
// With the last value kept the kill comes at tick 5, then about a second of grace polling: 6.1 s.
// With it forgotten the restored value counts as a change at tick 4 and the kill moves to tick 8.
const KEPT_MIN_MS = (STALE_SECONDS + 1) * MS_PER_SECOND;
const FORGOTTEN_MIN_MS = 7_500;
const GRACE_SLACK_MS = 2_500;

describe('agent-watchdog edge cases', { timeout: TEST_TIMEOUT_MS }, () => {
  const harness = useWatchdogHarness();

  const expectLastValueKept = async ({ blank }: { blank: () => void }): Promise<void> => {
    writeFileSync(harness.aliveFile, COUNTER);

    const run = await harness.watchdog({
      stale: STALE_SECONDS,
      command: ANNOUNCING_SLEEP,
      onStarted: () => {
        harness.after({ ms: BLANKED_AFTER_MS, action: blank });
        harness.after({
          ms: RESTORED_AFTER_MS,
          action: () => writeFileSync(harness.aliveFile, COUNTER),
        });
      },
    });

    expect(run.exitCode).toBe(KILLED_EXIT_CODE);
    expect(run.elapsedMs).toBeGreaterThanOrEqual(KEPT_MIN_MS);
    expect(run.elapsedMs).toBeLessThan(FORGOTTEN_MIN_MS);
  };

  it('an empty read neither resets the stale clock nor forgets the last value', async () => {
    await expectLastValueKept({ blank: () => writeFileSync(harness.aliveFile, '') });
  });

  it('a failed read neither resets the stale clock nor forgets the last value', async () => {
    await expectLastValueKept({ blank: () => rmSync(harness.aliveFile, { force: true }) });
  });

  it('kills with 137, after the grace period, a command that ignores TERM', async () => {
    const staleSeconds = 2;

    const run = await harness.watchdog({ stale: staleSeconds, command: TERM_IGNORING_SLEEP });

    expect(run.exitCode).toBe(KILLED_EXIT_CODE);
    // Waiting out the whole grace period is what shows that TERM did nothing.
    expect(run.elapsedMs).toBeGreaterThanOrEqual((staleSeconds + GRACE_SECONDS) * MS_PER_SECOND);
    expect(run.elapsedMs).toBeLessThan(
      (staleSeconds + GRACE_SECONDS) * MS_PER_SECOND + GRACE_SLACK_MS,
    );
  });
});
