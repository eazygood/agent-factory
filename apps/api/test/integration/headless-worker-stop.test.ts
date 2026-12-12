import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { finishedMessages, readEvents, readStage } from '../support/github-run-fixtures.ts';
import {
  TEST_INTERVALS,
  TEST_TIMEOUT_MS,
  queueRun,
  settled,
} from '../support/headless-worker-fixtures.ts';
import { useHeadlessWorkers } from '../support/headless-worker-harness.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { captureQueries } from '../support/query-capture.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const AFTER_STOP_ISSUE = 41;
// Several of every interval the worker has, so a sweep, a poll or a renewal left running shows.
const QUIET_PERIOD_MS = TEST_INTERVALS.sweepMs * 8;

describe('runHeadlessWorker: stopping', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  // Anything the worker left behind would touch the database within the quiet period.
  const queriesAfterStop = async () => {
    const next = await queueRun({ db, number: AFTER_STOP_ISSUE });
    const queries = await captureQueries({ db, action: () => sleep(QUIET_PERIOD_MS) });

    return { queries, next };
  };

  it('fails the run in flight as stopped by the operator, then resolves', async () => {
    const { ticketId, runId } = await queueRun({ db });
    const blocker = workers.blocking();
    const worker = workers.start({ agent: blocker.agent });

    await settled({ promise: blocker.entered });
    worker.controller.abort();
    await settled({ promise: worker.done });

    const events = await readEvents({ db, ticketId });

    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'failed' });
    expect(await readStage({ db, ticketId })).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
  });

  it('claims, sweeps and renews nothing once it has resolved after a run', async () => {
    await queueRun({ db });
    const blocker = workers.blocking();
    const worker = workers.start({ agent: blocker.agent });

    await settled({ promise: blocker.entered });
    worker.controller.abort();
    await settled({ promise: worker.done });

    const { queries, next } = await queriesAfterStop();

    expect(queries).toEqual([]);
    expect(await readRunRow({ db, runId: next.runId })).toMatchObject({ status: 'queued' });
  });

  it('resolves at once when stopped while idle, and then does nothing', async () => {
    const worker = workers.start({ fake: fakeRunPorts() });

    await sleep(TEST_INTERVALS.pollMs * 2);
    worker.controller.abort();
    await settled({ promise: worker.done });

    const { queries, next } = await queriesAfterStop();

    expect(queries).toEqual([]);
    expect(await readRunRow({ db, runId: next.runId })).toMatchObject({ status: 'queued' });
  });
});
