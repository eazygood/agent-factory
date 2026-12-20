import { describe, expect, it } from 'vitest';

import { currentBudgetMonth } from '../../src/entities/budget.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  readBudgetRepo,
  seedBudgetRepo,
  waitUntilReserveIsBlocked,
} from '../support/repo-budget-fixtures.ts';
import type { BudgetColumns } from '../support/repo-budget-fixtures.ts';

const OLD_MONTH = '2026-11';
const MONTHLY_BUDGET = 25;
const SMALL_BUDGET = 1;
const WANTED = 0.67;
const LARGE_WANT = 0.8;
const CHARGE = 0.43;
const SPENT_BEFORE = 3;
const SPENT_AFTER = 3.43;
const OLD_SPENT = 20;

describe('releasing a repository budget reservation', () => {
  const db = useMigratedDatabase();
  const month = currentBudgetMonth({ now: new Date() });

  const seedRepo = (columns?: BudgetColumns) => seedBudgetRepo({ db, columns });
  const readRepo = ({ repoId }: { repoId: number }) => readBudgetRepo({ db, repoId });
  const release = ({ repoId, inMonth }: { repoId: number; inMonth: string }) =>
    repoManager.releaseBudget({
      db,
      repoId,
      month: inMonth,
      reserved: WANTED,
      charge: CHARGE,
    });

  it('release moves reserved to spent', async () => {
    const repoId = await seedRepo({
      monthly_budget: MONTHLY_BUDGET,
      budget_month: month,
      budget_spent: SPENT_BEFORE,
    });

    await repoManager.reserveBudget({ db, repoId, wanted: WANTED });

    await release({ repoId, inMonth: month });

    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpent: SPENT_AFTER,
      budgetReserved: 0,
    });
  });

  it('release never drives reserved below zero', async () => {
    const repoId = await seedRepo({ budget_month: month, budget_reserved: CHARGE });

    await release({ repoId, inMonth: month });

    expect(await readRepo({ repoId })).toMatchObject({
      budgetSpent: CHARGE,
      budgetReserved: 0,
    });
  });

  it('release in an old month changes nothing', async () => {
    const repoId = await seedRepo({
      budget_month: month,
      budget_spent: SPENT_BEFORE,
      budget_reserved: WANTED,
    });
    const before = await readRepo({ repoId });

    await release({ repoId, inMonth: OLD_MONTH });

    expect(await readRepo({ repoId })).toEqual(before);
  });

  it('release after the counters moved to a new month leaves the new month alone', async () => {
    const repoId = await seedRepo({
      monthly_budget: MONTHLY_BUDGET,
      budget_month: OLD_MONTH,
      budget_spent: OLD_SPENT,
      budget_reserved: WANTED,
    });

    await repoManager.reserveBudget({ db, repoId, wanted: WANTED });

    await release({ repoId, inMonth: OLD_MONTH });

    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpent: 0,
      budgetReserved: WANTED,
    });
  });

  it('two reserves at once never exceed the budget', async () => {
    const repoId = await seedRepo({ monthly_budget: SMALL_BUDGET });
    const reserveInOwnTransaction = () =>
      db.transaction((trx) => repoManager.reserveBudget({ db: trx, repoId, wanted: LARGE_WANT }));

    const reservations = await Promise.all([reserveInOwnTransaction(), reserveInOwnTransaction()]);

    expect(reservations.filter((reservation) => reservation !== null)).toEqual([
      { reserved: LARGE_WANT, month },
    ]);
    expect((await readRepo({ repoId })).budgetReserved).toBe(LARGE_WANT);
  });

  it('makes a reserve that waits on the row lock see what the holder committed', async () => {
    const repoId = await seedRepo({ monthly_budget: SMALL_BUDGET });
    const holder = await db.transaction();

    try {
      await repoManager.reserveBudget({ db: holder, repoId, wanted: LARGE_WANT });
      const waiting = db.transaction((trx) =>
        repoManager.reserveBudget({ db: trx, repoId, wanted: LARGE_WANT }),
      );

      await waitUntilReserveIsBlocked({ db });
      await holder.commit();

      expect(await waiting).toBeNull();
    } finally {
      if (!holder.isCompleted()) {
        await holder.rollback();
      }
    }

    expect((await readRepo({ repoId })).budgetReserved).toBe(LARGE_WANT);
  });
});
