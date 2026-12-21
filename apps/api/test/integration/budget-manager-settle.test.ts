import { describe, expect, it } from 'vitest';

import { withTransaction } from '../../src/adapters/postgres-adapter.ts';
import { currentBudgetMonth } from '../../src/entities/budget.ts';
import type { SessionReservation } from '../../src/entities/budget.ts';
import * as budgetManager from '../../src/managers/budget-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { readBudget, startBudgetRun } from '../support/budget-run-fixtures.ts';
import type { BudgetRun } from '../support/budget-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { OTHER_WORKER } from '../support/run-lease-fixtures.ts';

const FIRST_SESSION = 1;
const CHARGE = 0.05;
const SECOND_ISSUE = 13;
const SECOND_WORKER = 'headless-c3d5';

describe('settling a session', () => {
  const db = useMigratedDatabase();
  const month = currentBudgetMonth({ now: new Date() });

  const reserved = async ({
    number,
    workerId,
  }: { number?: number; workerId?: string } = {}): Promise<{
    run: BudgetRun;
    reservation: SessionReservation;
  }> => {
    const run = await startBudgetRun({
      db,
      ...(number && { number }),
      ...(workerId && { workerId }),
    });
    const result = await budgetManager.reserveSession({
      db,
      runId: run.runId,
      workerId: run.workerId,
      repoId: run.repoId,
      sessionNumber: FIRST_SESSION,
    });

    if (result.kind !== 'reserved') {
      throw new Error(`Expected a reservation, got ${result.kind}`);
    }

    return { run, reservation: result.reservation };
  };

  const settle = ({
    run,
    reservation,
    workerId = run.workerId,
  }: {
    run: BudgetRun;
    reservation: SessionReservation;
    workerId?: string;
  }) =>
    budgetManager.settleSession({
      db,
      runId: run.runId,
      workerId,
      repoId: run.repoId,
      reservation,
      charge: CHARGE,
    });

  it("charges the run and moves the repo's month", async () => {
    const { run, reservation } = await reserved();

    expect(await settle({ run, reservation })).toBe(true);

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toMatchObject({ charged: CHARGE, reservation: null });
    expect(repo).toMatchObject({
      budgetMonth: month,
      budgetSpent: CHARGE,
      budgetReserved: 0,
    });
  });

  it("a second settle of the same reservation changes neither the run nor the repo's counters", async () => {
    const { run, reservation } = await reserved();
    const other = await reserved({ number: SECOND_ISSUE, workerId: SECOND_WORKER });

    expect(await settle({ run, reservation })).toBe(true);
    expect(await settle({ run, reservation })).toBe(false);

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget.charged).toBe(CHARGE);
    expect(repo.budgetSpent).toBe(CHARGE);
    expect(repo.budgetReserved).toBe(other.reservation.reserved);
  });

  it('returns false and writes nothing once the lease is lost', async () => {
    const { run, reservation } = await reserved();

    expect(await settle({ run, reservation, workerId: OTHER_WORKER })).toBe(false);

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toMatchObject({ charged: 0, reservation });
    expect(repo).toMatchObject({
      budgetSpent: 0,
      budgetReserved: reservation.reserved,
    });
  });
});

describe('settling an expired session', () => {
  const db = useMigratedDatabase();

  const sweepSettle = async ({ runId }: { runId: number }) => {
    const run = await runManager.findOne({ db, runId });

    await withTransaction({
      db,
      callback: (trx) => budgetManager.settleExpiredSession({ db: trx, run: run! }),
    });
  };

  it('the sweep charge releases the repo', async () => {
    const run = await startBudgetRun({ db });
    const result = await budgetManager.reserveSession({
      db,
      runId: run.runId,
      workerId: run.workerId,
      repoId: run.repoId,
      sessionNumber: FIRST_SESSION,
    });
    const reserved = result.kind === 'reserved' ? result.reservation.reserved : null;

    await sweepSettle({ runId: run.runId });

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toMatchObject({ charged: reserved, reservation: null });
    expect(repo).toMatchObject({ budgetSpent: reserved, budgetReserved: 0 });
  });

  it('leaves the repo alone when no reservation was open', async () => {
    const run = await startBudgetRun({ db });

    await sweepSettle({ runId: run.runId });

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toMatchObject({ charged: 0, reservation: null });
    expect(repo).toMatchObject({ budgetMonth: null, budgetSpent: 0, budgetReserved: 0 });
  });

  it('refuses a run read before its reservation was opened', async () => {
    const run = await startBudgetRun({ db });
    const before = await runManager.findOne({ db, runId: run.runId });

    await budgetManager.reserveSession({
      db,
      runId: run.runId,
      workerId: run.workerId,
      repoId: run.repoId,
      sessionNumber: FIRST_SESSION,
    });

    await expect(
      withTransaction({
        db,
        callback: (trx) => budgetManager.settleExpiredSession({ db: trx, run: before! }),
      }),
    ).rejects.toThrow(`Run ${run.runId} was charged for a reservation it was not read with`);

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget.charged).toBe(0);
    expect(repo.budgetSpent).toBe(0);
  });
});
