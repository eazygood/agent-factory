import { describe, expect, it } from 'vitest';

import { fakeModelProxy } from '../support/fake-model-proxy.ts';
import { fakeRunPorts, type PortCall } from '../support/fake-run-ports.ts';
import {
  TEST_TIMEOUT_MS,
  WAIT_INTERVAL_MS,
  WAIT_TIMEOUT_MS,
  queueRun,
  recordingLogger,
  settled,
} from '../support/headless-worker-fixtures.ts';
import { useHeadlessWorkers } from '../support/headless-worker-harness.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { failingWorker, mountCheckFailure } from '../support/mount-check-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { TRACE_ID_FORMAT } from '../support/run-tracing-fixtures.ts';
import { captureTraces } from '../support/trace-capture.ts';
import { waitFor } from '../support/wait-for.ts';

const STOP_ORDER = ['proxy.stop', 'tracing.shutdown'];

describe('runHeadlessWorker: tracing', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  // The proxy and the tracer share one call list, so the order they stopped in shows.
  const stopRecorder = () => {
    const calls: PortCall[] = [];
    const proxy = fakeModelProxy({ calls });
    const tracing = {
      shutdown: () => {
        calls.push({ name: 'tracing.shutdown', input: undefined });

        return Promise.resolve();
      },
    };
    const stopOrder = () =>
      calls.map(({ name }) => name).filter((name) => STOP_ORDER.includes(name));

    return { proxy, tracing, stopOrder };
  };

  it("a headless worker's claim stores a trace id", async () => {
    const { runId } = await queueRun({ db });
    const fake = fakeRunPorts({ tracing: captureTraces().tracing });

    workers.start({ fake });
    await waitFor({
      check: async () => (await readRunRow({ db, runId })).status === 'succeeded',
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

    expect((await readRunRow({ db, runId })).trace_id).toMatch(TRACE_ID_FORMAT);
  });

  it('the worker flushes traces after the proxy has stopped', async () => {
    const { proxy, tracing, stopOrder } = stopRecorder();
    const worker = workers.start({ fake: fakeRunPorts({ tracing }), proxy });

    worker.controller.abort();
    await settled({ promise: worker.done });

    expect(stopOrder()).toEqual(STOP_ORDER);
  });

  it('the worker flushes traces after the proxy has stopped when its loop throws', async () => {
    const { proxy, tracing, stopOrder } = stopRecorder();
    const fake = fakeRunPorts({
      tracing,
      mountCheck: { check: () => Promise.reject(mountCheckFailure({ code: '125' })) },
    });

    const failure = await settled({
      promise: failingWorker({ db, fake, proxy, logger: recordingLogger() }),
    });

    expect(failure).toBeInstanceOf(Error);
    expect(stopOrder()).toEqual(STOP_ORDER);
  });
});
