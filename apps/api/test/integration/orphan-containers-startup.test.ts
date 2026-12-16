import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import { fakeJanitor } from '../support/fake-janitor.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  TEST_TIMEOUT_MS,
  WAIT_INTERVAL_MS,
  WAIT_TIMEOUT_MS,
  queueRun,
} from '../support/headless-worker-fixtures.ts';
import { useHeadlessWorkers } from '../support/headless-worker-harness.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

// Several poll intervals: long enough that a worker which could claim would have done so.
const QUIET_PERIOD_MS = 300;

describe('runHeadlessWorker: the cleanup at start', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  // A container the new run starts must never meet a cleanup of the old ones still in flight.
  it('claims nothing until the cleanup of its old containers has finished', async () => {
    const { runId } = await queueRun({ db });
    let finishListing = (): void => undefined;
    const listing = new Promise<void>((resolve) => {
      finishListing = resolve;
    });
    const janitor = fakeJanitor();
    const fake = fakeRunPorts({
      janitor: { listManaged: async () => (await listing, janitor.port.listManaged()) },
    });

    workers.start({ fake });
    await sleep(QUIET_PERIOD_MS);

    const whileListing = (await readRunRow({ db, runId })).status;

    // Released first, so a failed expectation cannot leave the worker waiting on it.
    finishListing();
    expect(whileListing).toBe('queued');
    await waitFor({
      check: async () => (await readRunRow({ db, runId })).status !== 'queued',
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });
  });

  it('claims after a cleanup that failed, which is only logged', async () => {
    const { runId } = await queueRun({ db });
    const fake = fakeRunPorts({
      janitor: { listManaged: () => Promise.reject(new Error('the daemon is not running')) },
    });

    workers.start({ fake });
    await waitFor({
      check: async () => (await readRunRow({ db, runId })).status !== 'queued',
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });
  });
});
