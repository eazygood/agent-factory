import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';

import { runHeadlessWorker } from '../../src/worker/headless-worker.ts';
import { fakeModelProxy } from '../support/fake-model-proxy.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { OWNER, WORKER, headlessAgent } from '../support/github-run-fixtures.ts';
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
  MOUNT_CHECK_FAILED,
  failingWorker,
  mountCheckFailure,
} from '../support/mount-check-fixtures.ts';
import { captureQueries } from '../support/query-capture.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

// Several of every interval the worker has, so a claim, a sweep or a renewal shows.
const QUIET_PERIOD_MS = TEST_INTERVALS.sweepMs * 8;
const BIND_ERROR = new Error('listen EADDRINUSE: address already in use');
const STOP_ERROR = Object.assign(new Error('close failed: stop-text-canary'), {
  code: 'EPROXYSTOP',
});

describe('runHeadlessWorker: the model proxy', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  it('starts the proxy before it claims anything', async () => {
    const { runId } = await queueRun({ db });
    const gate = Promise.withResolvers<void>();
    const fake = fakeRunPorts();
    const proxy = fakeModelProxy({ calls: fake.calls, startGate: gate.promise });

    workers.start({ fake, proxy });
    await sleep(QUIET_PERIOD_MS);

    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'queued' });
    expect(proxy.started()).toBe(false);

    gate.resolve();
    await waitFor({
      check: async () => (await readRunRow({ db, runId })).status !== 'queued',
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

    expect(fake.namesOf().indexOf('proxy.start')).toBe(0);
  });

  it('stops the proxy once it is told to stop while idle', async () => {
    const proxy = fakeModelProxy();
    const worker = workers.start({ proxy });

    await sleep(TEST_INTERVALS.pollMs * 2);

    expect(proxy.stopped()).toBe(false);

    worker.controller.abort();
    await settled({ promise: worker.done });

    expect(proxy.stopped()).toBe(true);
  });

  it('stops the proxy after the in-flight run is finished, not before', async () => {
    const { runId } = await queueRun({ db });
    let statusWhenStopped: unknown = null;
    const proxy = fakeModelProxy({
      onStop: async () => {
        statusWhenStopped = (await readRunRow({ db, runId })).status;
      },
    });
    const blocker = workers.blocking();
    const worker = workers.start({ agent: blocker.agent, proxy });

    await settled({ promise: blocker.entered });
    worker.controller.abort();
    await settled({ promise: worker.done });

    expect(statusWhenStopped).toBe('failed');
  });

  it('fails at startup, claiming and sweeping nothing, when the proxy cannot start', async () => {
    const { runId } = await queueRun({ db });
    const controller = new AbortController();
    const proxy = fakeModelProxy({ startError: BIND_ERROR });
    const done = runHeadlessWorker({
      db,
      ports: fakeRunPorts().ports,
      agent: headlessAgent(),
      proxy,
      workerId: WORKER,
      owner: OWNER,
      secrets: [],
      signal: controller.signal,
      logger: recordingLogger(),
      intervals: TEST_INTERVALS,
    });

    try {
      const failure = await settled({
        promise: done.then(
          () => null,
          (error: unknown) => error,
        ),
      });

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toMatch(/model proxy could not start/i);
      expect((failure as Error).message).toContain('FACTORY_MODEL_PROXY_BIND_HOST');
      expect((failure as Error).cause).toBe(BIND_ERROR);

      const queries = await captureQueries({ db, action: () => sleep(QUIET_PERIOD_MS) });

      expect(queries).toEqual([]);
      expect(await readRunRow({ db, runId })).toMatchObject({ status: 'queued' });
    } finally {
      controller.abort();
    }
  });

  it('logs a proxy that fails to stop, and keeps the error that ended the worker', async () => {
    const fake = fakeRunPorts({
      mountCheck: { check: () => Promise.reject(mountCheckFailure({ code: '125' })) },
    });
    const proxy = fakeModelProxy({ calls: fake.calls, stopError: STOP_ERROR });
    const logger = recordingLogger();

    const failure = await settled({ promise: failingWorker({ db, fake, proxy, logger }) });

    expect((failure as Error).message).toBe(MOUNT_CHECK_FAILED);
    expect(logger.at('error')).toEqual([
      { level: 'error', details: { code: '125' }, message: 'mount check failed' },
      { level: 'error', details: { code: 'EPROXYSTOP' }, message: 'model proxy did not stop' },
    ]);
    expect(inspect(logger.entries)).not.toContain(STOP_ERROR.message);
  });

  it('fails with the stop error when the proxy fails to stop after a clean run', async () => {
    const proxy = fakeModelProxy({ stopError: STOP_ERROR });
    const worker = runHeadlessWorker({
      db,
      ports: fakeRunPorts().ports,
      agent: headlessAgent(),
      proxy,
      workerId: WORKER,
      owner: OWNER,
      secrets: [],
      signal: AbortSignal.abort(),
      logger: recordingLogger(),
      intervals: TEST_INTERVALS,
    });

    const failure = await settled({
      promise: worker.then(
        () => null,
        (error: unknown) => error,
      ),
    });

    expect(failure).toBe(STOP_ERROR);
  });
});
