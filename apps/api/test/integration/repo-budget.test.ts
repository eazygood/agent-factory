import { describe, expect, it } from 'vitest';

import {
  currentBudgetMonth,
  DEFAULT_MONTHLY_BUDGET_USD,
  MIN_SESSION_RESERVATION_USD,
} from '../../src/entities/budget.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readBudgetRepo, seedBudgetRepo } from '../support/repo-budget-fixtures.ts';
import type { BudgetColumns } from '../support/repo-budget-fixtures.ts';

const OLD_MONTH = '2026-11';
const UNKNOWN_REPO_ID = 999;
const MONTHLY_BUDGET_USD = 25;
const WANTED_USD = 0.67;
const NEARLY_SPENT_USD = 24.5;
const TOO_LITTLE_LEFT_USD = 24.8;
const SMALL_BUDGET_USD = 1;
const ALREADY_RESERVED_USD = 0.8;
const OLD_RESERVED_USD = 1;
const TWO_THIRDS_USD = 2 / 3;
const TRUNCATED_TWO_THIRDS_USD = 0.666666;
const REMAINDER_AFTER_WANTED_USD = 0.33;

describe('reserving a repository budget', () => {
  const db = useMigratedDatabase();
  const month = currentBudgetMonth({ now: new Date() });

  const seedRepo = (columns?: BudgetColumns) => seedBudgetRepo({ db, columns });
  const readRepo = ({ repoId }: { repoId: number }) => readBudgetRepo({ db, repoId });

  it('reserves the wanted amount and adds it to reserved', async () => {
    const repoId = await seedRepo({ monthly_budget_usd: MONTHLY_BUDGET_USD });

    const reservation = await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });

    expect(reservation).toEqual({ reservedUsd: WANTED_USD, month });
    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpentUsd: 0,
      budgetReservedUsd: WANTED_USD,
    });
  });

  it('reserves the remainder when less than wanted is left', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: MONTHLY_BUDGET_USD,
      budget_month: month,
      budget_spent_usd: NEARLY_SPENT_USD,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });

    expect(reservation).toEqual({ reservedUsd: MONTHLY_BUDGET_USD - NEARLY_SPENT_USD, month });
    expect(await readRepo({ repoId })).toMatchObject({
      budgetSpentUsd: NEARLY_SPENT_USD,
      budgetReservedUsd: MONTHLY_BUDGET_USD - NEARLY_SPENT_USD,
    });
  });

  it('refuses when less than the minimum is left', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: MONTHLY_BUDGET_USD,
      budget_month: month,
      budget_spent_usd: TOO_LITTLE_LEFT_USD,
    });
    const before = await readRepo({ repoId });

    const reservation = await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });

    expect(MONTHLY_BUDGET_USD - TOO_LITTLE_LEFT_USD).toBeLessThan(MIN_SESSION_RESERVATION_USD);
    expect(reservation).toBeNull();
    expect(await readRepo({ repoId })).toEqual(before);
  });

  it('refuses when the committed amount already exceeds the budget', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: SMALL_BUDGET_USD,
      budget_month: month,
      budget_spent_usd: SMALL_BUDGET_USD,
      budget_reserved_usd: SMALL_BUDGET_USD,
    });

    expect(await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD })).toBeNull();
  });

  it('counts what is already reserved as committed', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: SMALL_BUDGET_USD,
      budget_month: month,
      budget_reserved_usd: ALREADY_RESERVED_USD,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });

    expect(reservation).toBeNull();
    expect((await readRepo({ repoId })).budgetReservedUsd).toBe(ALREADY_RESERVED_USD);
  });

  it('refuses an unknown repo', async () => {
    const reservation = await repoManager.reserveBudget({
      db,
      repoId: UNKNOWN_REPO_ID,
      wantedUsd: WANTED_USD,
    });

    expect(reservation).toBeNull();
  });

  it('uses the default budget when none is set', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: null,
      budget_month: month,
      budget_spent_usd: DEFAULT_MONTHLY_BUDGET_USD - SMALL_BUDGET_USD,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });
    const next = await repoManager.reserveBudget({ db, repoId, wantedUsd: SMALL_BUDGET_USD });

    expect(reservation?.reservedUsd).toBe(WANTED_USD);
    expect(next?.reservedUsd).toBe(REMAINDER_AFTER_WANTED_USD);
  });

  it('reserves what the column can hold, rounded down', async () => {
    const repoId = await seedRepo();

    const reservation = await repoManager.reserveBudget({ db, repoId, wantedUsd: TWO_THIRDS_USD });

    expect(reservation?.reservedUsd).toBe(TRUNCATED_TWO_THIRDS_USD);
    expect((await readRepo({ repoId })).budgetReservedUsd).toBe(TRUNCATED_TWO_THIRDS_USD);
  });

  it('resets the counters in a new month', async () => {
    const repoId = await seedRepo({
      monthly_budget_usd: MONTHLY_BUDGET_USD,
      budget_month: OLD_MONTH,
      budget_spent_usd: MONTHLY_BUDGET_USD,
      budget_reserved_usd: OLD_RESERVED_USD,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wantedUsd: WANTED_USD });

    expect(reservation).toEqual({ reservedUsd: WANTED_USD, month });
    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpentUsd: 0,
      budgetReservedUsd: WANTED_USD,
    });
  });
});
