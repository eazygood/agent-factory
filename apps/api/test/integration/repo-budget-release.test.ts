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
const MONTHLY_BUDGET_USD = 25;
const SMALL_BUDGET_USD = 1;
const WANTED_USD = 0.67;
const LARGE_WANT_USD = 0.8;
const CHARGE_USD = 0.43;
const SPENT_BEFORE_USD = 3;
const SPENT_AFTER_USD = 3.43;
const OLD_SPENT_USD = 20;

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
      reservedUsd: WANTED_USD,
      chargeUsd: CHARGE_USD,
    });

  it('release moves reserved to spent', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: MONTHLY_BUDGET_USD,
      budget_month: month,
      budget_spent_usd: SPENT_BEFORE_USD,
    });

    await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });

    await release({ repoId, inMonth: month });

    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpentUsd: SPENT_AFTER_USD,
      budgetReservedUsd: 0,
    });
  });

  it('release never drives reserved below zero', async () => {
    const repoId = await seedRepo({ budget_month: month, budget_reserved_usd: CHARGE_USD });

    await release({ repoId, inMonth: month });

    expect(await readRepo({ repoId })).toMatchObject({
      budgetSpentUsd: CHARGE_USD,
      budgetReservedUsd: 0,
    });
  });

  it('release in an old month changes nothing', async () => {
    const repoId = await seedRepo({
      budget_month: month,
      budget_spent_usd: SPENT_BEFORE_USD,
      budget_reserved_usd: WANTED_USD,
    });
    const before = await readRepo({ repoId });

    await release({ repoId, inMonth: OLD_MONTH });

    expect(await readRepo({ repoId })).toEqual(before);
  });

  it('release after the counters moved to a new month leaves the new month alone', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: MONTHLY_BUDGET_USD,
      budget_month: OLD_MONTH,
      budget_spent_usd: OLD_SPENT_USD,
      budget_reserved_usd: WANTED_USD,
    });

    await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });

    await release({ repoId, inMonth: OLD_MONTH });

    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpentUsd: 0,
      budgetReservedUsd: WANTED_USD,
    });
  });

  it('two reserves at once never exceed the budget', async () => {
    const repoId = await seedRepo({ monthly_budget_usd: SMALL_BUDGET_USD });
    const reserveInOwnTransaction = () =>
      db.transaction((trx) =>
        repoManager.reserveBudget({ db: trx, repoId, wantedUsd: LARGE_WANT_USD }),
      );

    const reservations = await Promise.all([reserveInOwnTransaction(), reserveInOwnTransaction()]);

    expect(reservations.filter((reservation) => reservation !== null)).toEqual([
      { reservedUsd: LARGE_WANT_USD, month },
    ]);
    expect((await readRepo({ repoId })).budgetReservedUsd).toBe(LARGE_WANT_USD);
  });

  it('makes a reserve that waits on the row lock see what the holder committed', async () => {
    const repoId = await seedRepo({ monthly_budget_usd: SMALL_BUDGET_USD });
    const holder = await db.transaction();

    try {
      await repoManager.reserveBudget({ db: holder, repoId, wantedUsd: LARGE_WANT_USD });
      const waiting = db.transaction((trx) =>
        repoManager.reserveBudget({ db: trx, repoId, wantedUsd: LARGE_WANT_USD }),
      );

      await waitUntilReserveIsBlocked({ db });
      await holder.commit();

      expect(await waiting).toBeNull();
    } finally {
      if (!holder.isCompleted()) {
        await holder.rollback();
      }
    }

    expect((await readRepo({ repoId })).budgetReservedUsd).toBe(LARGE_WANT_USD);
  });
});
