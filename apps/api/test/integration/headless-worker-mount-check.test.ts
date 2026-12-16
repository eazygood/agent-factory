import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';

import { fakeModelProxy } from '../support/fake-model-proxy.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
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
  DOCKER_TEXT_CANARY,
  MOUNT_CHECK_FAILED,
  failingWorker,
  mountCheckFailure,
} from '../support/mount-check-fixtures.ts';
import { captureQueries } from '../support/query-capture.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

// Several of every interval the worker has, so a claim, a sweep or a cleanup shows.
const QUIET_PERIOD_MS = TEST_INTERVALS.sweepMs * 8;
const FULL_DEPTH = { depth: Infinity };

describe('runHeadlessWorker: the mount check', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  it('checks after the proxy starts, and before the start-up cleanup, the sweep and the first claim', async () => {
    const { runId } = await queueRun({ db });
    const gate = Promise.withResolvers<void>();
    const fake = fakeRunPorts({ mountCheck: { check: () => gate.promise } });
    const proxy = fakeModelProxy({ calls: fake.calls });

    workers.start({ fake, proxy });

    const queries = await captureQueries({ db, action: () => sleep(QUIET_PERIOD_MS) });

    expect(fake.namesOf()).toEqual(['proxy.start', 'mountCheck.check']);
    expect(queries).toEqual([]);
    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'queued' });

    gate.resolve();
    await waitFor({
      check: async () => (await readRunRow({ db, runId })).status !== 'queued',
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

    const names = fake.namesOf();

    expect(names.slice(0, 2)).toEqual(['proxy.start', 'mountCheck.check']);
    expect(names.indexOf('janitor.listManaged')).toBeGreaterThan(1);
    expect(names.indexOf('workspace.removeOlderThan')).toBeGreaterThan(1);
    expect(names.filter((name) => name === 'mountCheck.check')).toHaveLength(1);
  });

  it.each(['SENTINEL_NOT_VISIBLE', '125', 'ETIMEDOUT'])(
    'refuses to start on %s: fixed message, the code in the log, nothing claimed, proxy stopped',
    async (code) => {
      const { runId } = await queueRun({ db });
      const fake = fakeRunPorts({
        mountCheck: { check: () => Promise.reject(mountCheckFailure({ code })) },
      });
      const proxy = fakeModelProxy({ calls: fake.calls });
      const logger = recordingLogger();

      const failure = await settled({ promise: failingWorker({ db, fake, proxy, logger }) });

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe(MOUNT_CHECK_FAILED);
      expect(inspect(failure, FULL_DEPTH)).not.toContain(DOCKER_TEXT_CANARY);
      expect(inspect(logger.entries, FULL_DEPTH)).not.toContain(DOCKER_TEXT_CANARY);
      expect(logger.at('error')).toEqual([
        { level: 'error', details: { code }, message: 'mount check failed' },
      ]);
      expect(fake.namesOf()).toEqual(['proxy.start', 'mountCheck.check', 'proxy.stop']);
      expect(proxy.stopped()).toBe(true);

      const queries = await captureQueries({ db, action: () => sleep(QUIET_PERIOD_MS) });

      expect(queries).toEqual([]);
      expect(await readRunRow({ db, runId })).toMatchObject({ status: 'queued' });
    },
  );
});
