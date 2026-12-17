import { afterEach, describe, expect, it, vi } from 'vitest';

import * as runLeaseManager from '../../src/managers/run-lease-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { containerOf } from '../support/fake-janitor.ts';
import { TEST_TIMEOUT_MS } from '../support/headless-worker-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  LEASE_MS,
  OTHER_WORKER,
  readRunRow,
  setHeartbeatAge,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';

const STALE_AGE = '10 minutes';
const JUST_INSIDE_LEASE = '55 seconds';
const JUST_OUTSIDE_LEASE = '65 seconds';
const CLOCK_SKEW_MS = 10 * 60_000;
const OWN = 'headless-own1';
const FORMER_WORKER = 'headless-gone9';

describe('runLeaseManager.selectOrphanContainers', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const select = ({
    containers,
    atStart = false,
  }: {
    containers: ReturnType<typeof containerOf>[];
    atStart?: boolean;
  }) =>
    runLeaseManager.selectOrphanContainers({
      db,
      containers,
      workerId: OWN,
      atStart,
      leaseMs: LEASE_MS,
    });

  it('reads every run in one query, each id once, and none when there is no container', async () => {
    const read = vi.spyOn(runManager, 'findManyLivenessByIds');
    const { runId } = await startHeadlessRun({ db, number: 1, workerId: OTHER_WORKER });

    expect(await select({ containers: [] })).toEqual([]);
    expect(read).not.toHaveBeenCalled();

    await select({
      containers: [
        containerOf({ name: 'a', runId, workerId: OTHER_WORKER }),
        containerOf({ name: 'b', runId, workerId: OTHER_WORKER }),
        containerOf({ name: 'c', runId: null }),
      ],
    });

    expect(read).toHaveBeenCalledExactlyOnceWith({ db, runIds: [runId], leaseMs: LEASE_MS });
  });

  it('judges the heartbeat against the lease, whoever owns the run', async () => {
    const inside = await startHeadlessRun({ db, number: 2, workerId: OTHER_WORKER });
    const outside = await startHeadlessRun({ db, number: 3, workerId: OTHER_WORKER });

    await setHeartbeatAge({ db, runId: inside.runId, age: JUST_INSIDE_LEASE });
    await setHeartbeatAge({ db, runId: outside.runId, age: JUST_OUTSIDE_LEASE });

    expect(
      await select({
        containers: [
          containerOf({ name: 'inside', runId: inside.runId, workerId: OTHER_WORKER }),
          containerOf({ name: 'outside', runId: outside.runId, workerId: OTHER_WORKER }),
        ],
      }),
    ).toEqual(['outside']);
  });

  // Only Date is faked, so the pg connection keeps working while the worker's clock is wrong.
  it.each([
    { side: 'ahead of', skewMs: CLOCK_SKEW_MS },
    { side: 'behind', skewMs: -CLOCK_SKEW_MS },
  ])(
    'judges staleness by the database clock when the worker clock is $side it',
    async ({ skewMs }) => {
      const fresh = await startHeadlessRun({ db, number: 6, workerId: OTHER_WORKER });
      const stale = await startHeadlessRun({ db, number: 7, workerId: OTHER_WORKER });

      await setHeartbeatAge({ db, runId: stale.runId, age: STALE_AGE });
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + skewMs);

      expect(
        await select({
          containers: [
            containerOf({ name: 'fresh', runId: fresh.runId, workerId: OTHER_WORKER }),
            containerOf({ name: 'stale', runId: stale.runId, workerId: OTHER_WORKER }),
          ],
        }),
      ).toEqual(['stale']);
    },
  );

  it('takes the containers of its own worker id only at start', async () => {
    const own = await startHeadlessRun({ db, number: 4, workerId: OWN });
    const containers = [containerOf({ name: 'own', runId: own.runId, workerId: OWN })];

    expect(await select({ containers, atStart: true })).toEqual(['own']);
    expect(await select({ containers, atStart: false })).toEqual([]);
  });

  it('a container of a former owner is an orphan', async () => {
    const { runId } = await startHeadlessRun({ db, number: 8, workerId: OTHER_WORKER });

    expect(
      await select({
        containers: [
          containerOf({ name: 'current', runId, workerId: OTHER_WORKER }),
          containerOf({ name: 'former', runId, workerId: FORMER_WORKER }),
        ],
      }),
    ).toEqual(['former']);
  });

  it('treats a run that is no longer running as gone, and never writes', async () => {
    const { runId } = await startHeadlessRun({ db, number: 5, workerId: OTHER_WORKER });

    await db(DbTables.Runs).where({ id: runId }).update({ status: 'failed' });

    const before = await readRunRow({ db, runId });

    expect(await select({ containers: [containerOf({ name: 'x', runId })] })).toEqual(['x']);
    expect(await readRunRow({ db, runId })).toEqual(before);
  });
});
