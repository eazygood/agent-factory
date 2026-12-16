import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { finishedMessages, readEvents, readStage } from '../support/github-run-fixtures.ts';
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
import { exhaustSessions, readRunRow } from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const SWEEPER = 'sweeper-1';
const NO_LEASE_MS = 0;
const FAILED_RENEWALS = 2;
const RENEWALS_AFTER_FAILURES = 2;
const PUBLISH_CALLS = ['git.pushCommit', 'github.openPullRequest', 'github.requestReview'];
// Several polls, so a worker that was going to resolve after the run has done so by then.
const QUIET_PERIOD_MS = TEST_INTERVALS.pollMs * 8;

describe('runHeadlessWorker: the lease', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  const until = ({ check }: { check: () => boolean | Promise<boolean> }) =>
    waitFor({
      check: async () => check(),
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stops the agent and writes nothing more when the heartbeat finds the lease lost', async () => {
    const { ticketId, runId } = await queueRun({ db });
    const blocker = workers.blocking();
    const fake = fakeRunPorts();
    const logger = recordingLogger();
    const worker = workers.start({ fake, agent: blocker.agent, logger });

    await settled({ promise: blocker.entered });
    // With a session left the sweep would requeue the run and this worker would claim it again.
    await exhaustSessions({ db, runId });
    await sweepExpiredRuns({
      db,
      agent: HEADLESS_AGENT_NAME,
      leaseMs: NO_LEASE_MS,
      actor: SWEEPER,
    });
    await until({ check: () => blocker.aborted() });
    await until({ check: () => fake.logState.closed });

    const before = await readEvents({ db, ticketId });
    const rowBefore = await readRunRow({ db, runId });

    worker.controller.abort();
    await settled({ promise: worker.done });

    expect(await readEvents({ db, ticketId })).toEqual(before);
    expect(await readRunRow({ db, runId })).toEqual(rowBefore);
    expect(rowBefore.status).toBe('failed');
    expect(await readStage({ db, ticketId })).toBe('failed');
    expect(finishedMessages({ events: before })).toEqual([RUN_FAILURES.gaveUp]);
    expect(fake.namesOf().filter((name) => PUBLISH_CALLS.includes(name))).toEqual([]);
    expect(logger.at('warn')).toHaveLength(1);
  });

  // The renewal itself is made to throw, the way an unreachable database would make it.
  it('keeps working the run when renewals throw, because a throw is not a lost lease', async () => {
    const { runId } = await queueRun({ db });
    const renewLease = vi.spyOn(runManager, 'renewLease');
    const logger = recordingLogger();
    const blocker = workers.blocking();

    for (let failure = 0; failure < FAILED_RENEWALS; failure += 1) {
      renewLease.mockRejectedValueOnce(new Error('connection reset'));
    }

    workers.start({ agent: blocker.agent, logger });
    await settled({ promise: blocker.entered });
    await until({
      check: () => renewLease.mock.calls.length >= FAILED_RENEWALS + RENEWALS_AFTER_FAILURES,
    });

    expect(blocker.aborted()).toBe(false);
    expect(logger.at('warn')).toEqual([]);
    expect(logger.at('error')).toHaveLength(FAILED_RENEWALS);
    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'running' });

    blocker.release();
    await until({ check: async () => (await readRunRow({ db, runId })).status === 'succeeded' });

    expect(blocker.aborted()).toBe(false);
  });

  it('does not resolve while a lease renewal is still in flight', async () => {
    const { runId } = await queueRun({ db });
    let finishRenewal: () => void = () => undefined;
    const renewal = new Promise<null>((resolve) => {
      finishRenewal = () => resolve(null);
    });
    // Only the heartbeat's first renewal hangs: the pipeline renews before it publishes.
    const renewLease = vi.spyOn(runManager, 'renewLease').mockReturnValueOnce(renewal);
    const logger = recordingLogger();
    const blocker = workers.blocking();
    const worker = workers.start({ agent: blocker.agent, logger });
    let resolved = false;

    void worker.done.then(() => {
      resolved = true;
    });

    try {
      await settled({ promise: blocker.entered });
      await until({ check: () => renewLease.mock.calls.length > 0 });
      blocker.release();
      await until({ check: async () => (await readRunRow({ db, runId })).status === 'succeeded' });
      worker.controller.abort();
      await sleep(QUIET_PERIOD_MS);

      expect(resolved).toBe(false);
    } finally {
      finishRenewal();
    }

    await settled({ promise: worker.done });

    expect(logger.at('warn')).toEqual([]);
    expect(logger.at('error')).toEqual([]);
  });
});
