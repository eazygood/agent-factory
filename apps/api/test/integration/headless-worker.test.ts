import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { fakeRunPorts, PULL_REQUEST } from '../support/fake-run-ports.ts';
import {
  finishedMessages,
  headlessAgent,
  readEvents,
  readStage,
} from '../support/github-run-fixtures.ts';
import {
  TEST_INTERVALS,
  TEST_TIMEOUT_MS,
  WAIT_INTERVAL_MS,
  WAIT_TIMEOUT_MS,
  queueRun,
  recordingLogger,
} from '../support/headless-worker-fixtures.ts';
import { useHeadlessWorkers } from '../support/headless-worker-harness.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  OTHER_WORKER,
  exhaustSessions,
  readRunRow,
  setHeartbeatAge,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const EXPIRED_AGE = '10 minutes';
// Longer than any test, so only the sweep at start can have run.
const NO_PERIODIC_SWEEP_MS = 600_000;
const SETTLE_MS = TEST_INTERVALS.heartbeatMs * 6;
const OTHER_ISSUES = { unreserved: 21, simulated: 22, headless: 23 };

describe('runHeadlessWorker: working runs', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  const statusOf = async ({ runId }: { runId: number }) => (await readRunRow({ db, runId })).status;

  const untilStatus = ({ runId, status }: { runId: number; status: string }) =>
    waitFor({
      check: async () => (await statusOf({ runId })) === status,
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

  it('fails an expired run of another worker, with no sessions left, as soon as it starts', async () => {
    const { ticketId, runId } = await startHeadlessRun({ db, workerId: OTHER_WORKER });

    // With a session left the sweep would requeue the run and this worker would claim it.
    await exhaustSessions({ db, runId });
    await setHeartbeatAge({ db, runId, age: EXPIRED_AGE });
    workers.start({ intervals: { sweepMs: NO_PERIODIC_SWEEP_MS } });
    await untilStatus({ runId, status: 'failed' });

    expect(await readStage({ db, ticketId })).toBe('failed');
    expect(finishedMessages({ events: await readEvents({ db, ticketId }) })).toEqual([
      RUN_FAILURES.gaveUp,
    ]);
  });

  it('claims a queued run, works it, records the pull request and stops renewing', async () => {
    const { ticketId, runId } = await queueRun({ db });
    const renewals = workers.countRenewals();
    const logger = recordingLogger();
    const agent = headlessAgent({
      workTicket: async () => {
        await waitFor({
          check: () => Promise.resolve(renewals() > 0),
          timeoutMs: WAIT_TIMEOUT_MS,
          intervalMs: WAIT_INTERVAL_MS,
        });

        return { status: 'succeeded', message: 'The agent finished' };
      },
    });

    workers.start({ fake: fakeRunPorts(), agent, logger });
    await untilStatus({ runId, status: 'succeeded' });

    const row = await readRunRow({ db, runId });
    const written = renewals();

    expect(await readStage({ db, ticketId })).toBe('review');
    expect(row).toMatchObject({
      pull_request_number: PULL_REQUEST.number,
      pull_request_url: PULL_REQUEST.url,
    });
    await sleep(SETTLE_MS);
    expect(renewals()).toBe(written);
    expect(logger.at('warn')).toEqual([]);
  });

  it('claims only the runs reserved for claude-headless', async () => {
    const unreserved = await queueRun({ db, number: OTHER_ISSUES.unreserved, agent: null });
    const simulated = await queueRun({
      db,
      number: OTHER_ISSUES.simulated,
      agent: SIMULATED_AGENT_NAME,
    });
    const headless = await queueRun({ db, number: OTHER_ISSUES.headless });

    workers.start();
    await untilStatus({ runId: headless.runId, status: 'succeeded' });
    await sleep(SETTLE_MS);

    for (const { runId } of [unreserved, simulated]) {
      expect(await readRunRow({ db, runId })).toMatchObject({ status: 'queued', worker_id: null });
    }
  });
});
