import { describe, expect, it } from 'vitest';

import { currentBudgetMonth } from '../../src/entities/budget.ts';
import type { SessionReservation } from '../../src/entities/budget.ts';
import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import * as budgetManager from '../../src/managers/budget-manager.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { readBudget, startBudgetRun } from '../support/budget-run-fixtures.ts';
import type { BudgetRun } from '../support/budget-run-fixtures.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  EXPIRED_HEARTBEAT_AGE,
  exhaustSessions,
  LEASE_MS,
  OTHER_WORKER,
  readRunRow,
  setHeartbeatAge,
} from '../support/run-lease-fixtures.ts';

const SWEEPER = 'sweeper-1';
const FIRST_SESSION = 1;
const SECOND_SESSION = 2;
const THIRD_OF_DEFAULT_CAP_USD = 0.6667;
const SHARE_PRECISION_DIGITS = 4;
const GAVE_UP_MESSAGE = 'Gave up after 3 agent sessions';

describe("sweepExpiredRuns: a dead worker's reservation", () => {
  const db = useMigratedDatabase();
  const month = currentBudgetMonth({ now: new Date() });

  const sweep = () =>
    sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: LEASE_MS, actor: SWEEPER });

  const reserve = ({ run, sessionNumber }: { run: BudgetRun; sessionNumber: number }) =>
    budgetManager.reserveSession({
      db,
      runId: run.runId,
      workerId: run.workerId,
      repoId: run.repoId,
      sessionNumber,
    });

  // A claimed run that holds its first session's reservation and whose worker has stopped beating.
  const deadWorkersRun = async ({ sessionsUsedUp = false }: { sessionsUsedUp?: boolean } = {}) => {
    const run = await startBudgetRun({ db });
    const result = await reserve({ run, sessionNumber: FIRST_SESSION });

    if (result.kind !== 'reserved') {
      throw new Error(`Expected a reservation, got ${result.kind}`);
    }

    await setHeartbeatAge({ db, runId: run.runId, age: EXPIRED_HEARTBEAT_AGE });
    if (sessionsUsedUp) {
      await exhaustSessions({ db, runId: run.runId });
    }

    return { run, reservation: result.reservation };
  };

  const expectCharged = async ({
    run,
    reservation,
  }: {
    run: BudgetRun;
    reservation: SessionReservation;
  }) => {
    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toMatchObject({ chargedUsd: reservation.reservedUsd, reservation: null });
    expect(repo).toMatchObject({
      budgetMonth: month,
      budgetSpentUsd: reservation.reservedUsd,
      budgetReservedUsd: 0,
    });
  };

  it('charges the open reservation and releases the repo when it requeues the run', async () => {
    const { run, reservation } = await deadWorkersRun();

    expect(await sweep()).toBe(1);

    await expectCharged({ run, reservation });
    expect(await readRunRow({ db, runId: run.runId })).toMatchObject({ status: 'queued' });
  });

  it('charges and releases the reservation of a run it gives up on', async () => {
    const { run, reservation } = await deadWorkersRun({ sessionsUsedUp: true });

    expect(await sweep()).toBe(1);

    await expectCharged({ run, reservation });
    expect(await readRunRow({ db, runId: run.runId })).toMatchObject({ status: 'failed' });
    expect(
      await db(DbTables.Events).where({ run_id: run.runId, type: 'run_finished' }).first('message'),
    ).toEqual({ message: GAVE_UP_MESSAGE });
  });

  it('leaves the restart claim room to reserve its session', async () => {
    const { run } = await deadWorkersRun();

    await sweep();

    const claim = await claimNextRun({
      db,
      workerId: OTHER_WORKER,
      agent: fakeAgent({ name: HEADLESS_AGENT_NAME, simulated: false }),
    });

    expect(claim!.run.id).toBe(run.runId);

    const result = await reserve({
      run: { ...run, workerId: OTHER_WORKER },
      sessionNumber: SECOND_SESSION,
    });

    expect(result).toMatchObject({ kind: 'reserved' });
    if (result.kind !== 'reserved') {
      throw new Error('Expected a reservation');
    }
    expect(result.reservation.reservedUsd).toBeCloseTo(
      THIRD_OF_DEFAULT_CAP_USD,
      SHARE_PRECISION_DIGITS,
    );
  });

  it('leaves the repo alone when the run holds no reservation', async () => {
    const run = await startBudgetRun({ db });

    await setHeartbeatAge({ db, runId: run.runId, age: EXPIRED_HEARTBEAT_AGE });

    expect(await sweep()).toBe(1);

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toMatchObject({ chargedUsd: 0, reservation: null });
    expect(repo).toMatchObject({ budgetSpentUsd: 0, budgetReservedUsd: 0 });
    expect(await readRunRow({ db, runId: run.runId })).toMatchObject({ status: 'queued' });
  });

  it("refuses the stalled owner a late settle, so the sweep's charge stands", async () => {
    const { run, reservation } = await deadWorkersRun();

    await sweep();

    const settled = await budgetManager.settleSession({
      db,
      runId: run.runId,
      workerId: run.workerId,
      repoId: run.repoId,
      reservation,
      chargeUsd: reservation.reservedUsd / 2,
    });

    expect(settled).toBe(false);
    await expectCharged({ run, reservation });
  });

  it('rolls the charge back with the run when the sweep fails after it', async () => {
    const { run } = await deadWorkersRun();
    const before = await readBudget({ db, ...run });
    const runRowBefore = await readRunRow({ db, runId: run.runId });

    try {
      await db.raw(`
      CREATE FUNCTION fail_event_insert() RETURNS trigger AS $$
      BEGIN
        IF NEW.type = 'run_requeued' THEN RAISE EXCEPTION 'run_requeued insert refused'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
      await db.raw(
        'CREATE TRIGGER fail_event_insert BEFORE INSERT ON events FOR EACH ROW EXECUTE FUNCTION fail_event_insert()',
      );

      await expect(sweep()).rejects.toThrow('run_requeued insert refused');
    } finally {
      await db.raw('DROP TRIGGER IF EXISTS fail_event_insert ON events');
      await db.raw('DROP FUNCTION IF EXISTS fail_event_insert()');
    }

    expect(before.run.reservation).not.toBeNull();
    expect(await readBudget({ db, ...run })).toEqual(before);
    expect(await readRunRow({ db, runId: run.runId })).toEqual(runRowBefore);
  });
});
