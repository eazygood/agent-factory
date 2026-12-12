import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import { RUN_RENEW_QUERY_TIMEOUT_MS } from '../../src/entities/run-constants.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { HEADLESS_WORKER, startHeadlessRun } from '../support/run-lease-fixtures.ts';

const SHORT_TIMEOUT_MS = 200;
// "About a second": generous against the 200 ms timeout, tiny against a hang.
const REJECTION_BOUND_MS = 1_500;

type QueryEvent = { sql: string; timeout?: number | false; cancelOnTimeout?: boolean };

describe('renewLease query timeout', () => {
  const db = useMigratedDatabase();

  const owner = async () => {
    const { runId } = await startHeadlessRun({ db });

    return { db, runId, workerId: HEADLESS_WORKER };
  };

  // The open transaction holds the row, so the renewal's UPDATE waits on it like a hung
  // connection would.
  const holdingRunRow = async ({ runId }: { runId: number }) => {
    const holder = await db.transaction();

    await holder.raw('SELECT id FROM runs WHERE id = ? FOR UPDATE', [runId]);

    return holder;
  };

  it('rejects within about a second when the run row is locked, instead of hanging', async () => {
    const lease = await owner();
    const holder = await holdingRunRow({ runId: lease.runId });

    try {
      // Raced against a guard so a missing timeout fails this test and does not hang it.
      const outcome = await Promise.race([
        runManager.renewLease({ ...lease, timeoutMs: SHORT_TIMEOUT_MS }).then(
          () => 'returned',
          () => 'rejected',
        ),
        sleep(REJECTION_BOUND_MS).then(() => 'hung'),
      ]);

      expect(outcome).toBe('rejected');
    } finally {
      await holder.rollback();
    }
  });

  it('returns the run once the lock is released', async () => {
    const lease = await owner();
    const holder = await holdingRunRow({ runId: lease.runId });

    await holder.rollback();

    expect(await runManager.renewLease({ ...lease, timeoutMs: SHORT_TIMEOUT_MS })).toMatchObject({
      id: lease.runId,
      status: 'running',
    });
  });

  it('cancels the query on timeout, bounded by RUN_RENEW_QUERY_TIMEOUT_MS by default', async () => {
    const lease = await owner();
    const events: QueryEvent[] = [];
    const listener = (event: QueryEvent) => events.push(event);

    db.on('query', listener);
    await runManager.renewLease(lease);
    db.removeListener('query', listener);

    const renewal = events.find(({ sql }) => sql.includes('"heartbeat_at"'));

    expect(renewal).toMatchObject({ timeout: RUN_RENEW_QUERY_TIMEOUT_MS, cancelOnTimeout: true });
  });

  it('leaves the other fenced writes without a timeout', async () => {
    const lease = await owner();
    const events: QueryEvent[] = [];
    const listener = (event: QueryEvent) => events.push(event);

    db.on('query', listener);
    await runManager.recordBranch({ ...lease, branch: 'factory/12-keep-order' });
    db.removeListener('query', listener);

    const write = events.find(({ sql }) => sql.includes('"branch"'));

    expect(write).toMatchObject({ timeout: false, cancelOnTimeout: false });
  });
});
