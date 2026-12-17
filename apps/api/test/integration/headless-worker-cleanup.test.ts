import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { WORKSPACE_RETENTION_DAYS } from '../../src/entities/run-constants.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  TEST_TIMEOUT_MS,
  WAIT_INTERVAL_MS,
  WAIT_TIMEOUT_MS,
  queueRun,
  recordingLogger,
} from '../support/headless-worker-fixtures.ts';
import { useHeadlessWorkers } from '../support/headless-worker-harness.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const FIRST_TICKET_ISSUE = 31;
const OTHER_TICKET_ISSUE = 32;
const RETENTION_FAILURE = new Error('the workspace disk is gone');

describe('runHeadlessWorker: workspace cleanup', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  const untilSucceeded = ({ runId }: { runId: number }) =>
    waitFor({
      check: async () => (await readRunRow({ db, runId })).status === 'succeeded',
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

  const finishedRun = async ({ number }: { number: number }) => {
    const queued = await queueRun({ db, number });

    await db(DbTables.Runs).where({ id: queued.runId }).update({ status: 'failed' });

    return queued;
  };

  // The publish step removes the run's own checkouts, so the calls for other runs are the ones
  // this cleanup made.
  const removedForOtherRuns = ({
    fake,
    runId,
  }: {
    fake: ReturnType<typeof fakeRunPorts>;
    runId: number;
  }) =>
    (fake.inputsOf('workspace.remove') as { runId: number }[]).filter(
      (input) => input.runId !== runId,
    );

  it("removes the checkouts of the ticket's earlier runs, and only those, before working a run", async () => {
    const earlier = await finishedRun({ number: FIRST_TICKET_ISSUE });

    await finishedRun({ number: OTHER_TICKET_ISSUE });
    const current = await runManager.createOne({
      db,
      ticketId: earlier.ticketId,
      agent: HEADLESS_AGENT_NAME,
    });
    const fake = fakeRunPorts();

    workers.start({ fake });
    await untilSucceeded({ runId: current.id });

    expect(removedForOtherRuns({ fake, runId: current.id })).toEqual([{ runId: earlier.runId }]);
  });

  it('removes nothing of another run for a ticket on its first run', async () => {
    const { runId } = await queueRun({ db });
    const fake = fakeRunPorts();

    workers.start({ fake });
    await untilSucceeded({ runId });

    expect(removedForOtherRuns({ fake, runId })).toEqual([]);
  });

  it('removes workspaces past the retention once, when it starts', async () => {
    const { runId } = await queueRun({ db });
    const fake = fakeRunPorts();

    workers.start({ fake });
    await untilSucceeded({ runId });

    expect(fake.inputsOf('workspace.removeOlderThan')).toEqual([
      { days: WORKSPACE_RETENTION_DAYS },
    ]);
  });

  it('keeps working when the retention removal fails, and logs it', async () => {
    const { runId } = await queueRun({ db });
    const logger = recordingLogger();
    const fake = fakeRunPorts({
      workspace: { removeOlderThan: () => Promise.reject(RETENTION_FAILURE) },
    });

    workers.start({ fake, logger });
    await untilSucceeded({ runId });

    expect(fake.inputsOf('workspace.removeOlderThan')).toHaveLength(1);
    expect(logger.at('error').map(({ message }) => message)).toEqual([
      'workspace retention failed',
    ]);
  });

  it('keeps working the run when removing earlier workspaces fails', async () => {
    const earlier = await finishedRun({ number: FIRST_TICKET_ISSUE });
    const current = await runManager.createOne({
      db,
      ticketId: earlier.ticketId,
      agent: HEADLESS_AGENT_NAME,
    });
    const logger = recordingLogger();
    // Only the earlier run's removal fails: the publish step's removal of the run's own
    // checkouts logs its own error.
    const fake = fakeRunPorts({
      workspace: {
        remove: ({ runId }) =>
          runId === earlier.runId ? Promise.reject(RETENTION_FAILURE) : Promise.resolve(),
      },
    });

    workers.start({ fake, logger });
    await untilSucceeded({ runId: current.id });

    expect(logger.at('error').map(({ message }) => message)).toEqual([
      'removing earlier workspaces failed',
    ]);
  });
});
