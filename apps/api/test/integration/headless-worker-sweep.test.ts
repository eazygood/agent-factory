import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RUN_REQUEUED_MESSAGE } from '../../src/entities/run-constants.ts';
import * as runLeaseManager from '../../src/managers/run-lease-manager.ts';
import { finishedMessages, readEvents } from '../support/github-run-fixtures.ts';
import {
  TEST_INTERVALS,
  TEST_TIMEOUT_MS,
  WAIT_INTERVAL_MS,
  WAIT_TIMEOUT_MS,
  queueRun,
  recordingLogger,
  settled,
} from '../support/headless-worker-fixtures.ts';
import { useHeadlessWorkers } from '../support/headless-worker-harness.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  OTHER_WORKER,
  readRunRow,
  setHeartbeatAge,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const EXPIRED_AGE = '10 minutes';
const LONG_POLL_MS = 600_000;
const SWEEPS_BEFORE_EXPIRY = 2;
const SWEEP_TICKS_TO_WATCH = 6;
const OTHER_ISSUE = 51;

describe('runHeadlessWorker: the periodic sweep', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const until = ({ check }: { check: () => boolean | Promise<boolean> }) =>
    waitFor({
      check: async () => check(),
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

  // The worker polls rarely, so it cannot claim the run before the other worker holds it.
  const expiredRunOfAnotherWorker = async () => {
    const run = await startHeadlessRun({ db, workerId: OTHER_WORKER });

    await setHeartbeatAge({ db, runId: run.runId, age: EXPIRED_AGE });

    return run;
  };

  it('requeues an expired run that appears after it started', async () => {
    const sweep = vi.spyOn(runLeaseManager, 'sweepExpiredRuns');

    workers.start({ intervals: { pollMs: LONG_POLL_MS } });
    await until({ check: () => sweep.mock.calls.length >= SWEEPS_BEFORE_EXPIRY });

    const { ticketId, runId } = await expiredRunOfAnotherWorker();

    await until({ check: async () => (await readRunRow({ db, runId })).status === 'queued' });

    const events = await readEvents({ db, ticketId });

    expect(finishedMessages({ events })).toEqual([]);
    expect(
      events.filter(({ type }) => type === 'run_requeued').map(({ message }) => message),
    ).toEqual([RUN_REQUEUED_MESSAGE]);
  });

  it('logs a sweep that throws and goes on sweeping and working', async () => {
    const sweep = vi.spyOn(runLeaseManager, 'sweepExpiredRuns');
    const logger = recordingLogger();
    const queued = await queueRun({ db, number: OTHER_ISSUE });

    sweep.mockRejectedValueOnce(new Error('the database dropped the sweep'));
    workers.start({ logger, intervals: { pollMs: LONG_POLL_MS } });
    await until({ check: () => sweep.mock.calls.length >= SWEEPS_BEFORE_EXPIRY });

    const expired = await expiredRunOfAnotherWorker();

    await until({
      check: async () => (await readRunRow({ db, runId: expired.runId })).status === 'queued',
    });

    await until({
      check: async () => (await readRunRow({ db, runId: queued.runId })).status === 'succeeded',
    });

    expect(logger.at('error').map(({ message }) => message)).toEqual(['lease sweep failed']);
  });

  it('does not stack sweeps, and a slow sweep does not hold up the runs', async () => {
    const sweep = vi.spyOn(runLeaseManager, 'sweepExpiredRuns');
    let release: (count: number) => void = () => undefined;

    sweep.mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );

    const { runId } = await queueRun({ db, number: OTHER_ISSUE });
    const worker = workers.start();

    await until({ check: async () => (await readRunRow({ db, runId })).status === 'succeeded' });
    await sleep(TEST_INTERVALS.sweepMs * SWEEP_TICKS_TO_WATCH);

    expect(sweep).toHaveBeenCalledTimes(1);

    sweep.mockResolvedValue(0);
    release(0);
    worker.controller.abort();
    await settled({ promise: worker.done });
  });
});
