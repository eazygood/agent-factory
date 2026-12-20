import { describe, expect, it } from 'vitest';

import {
  currentBudgetMonth,
  DEFAULT_MONTHLY_BUDGET,
  MIN_SESSION_RESERVATION,
} from '../../src/entities/budget.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readBudgetRepo, seedBudgetRepo } from '../support/repo-budget-fixtures.ts';
import type { BudgetColumns } from '../support/repo-budget-fixtures.ts';

const OLD_MONTH = '2026-11';
const UNKNOWN_REPO_ID = 999;
const MONTHLY_BUDGET = 25;
const WANTED = 0.67;
const NEARLY_SPENT = 24.5;
const TOO_LITTLE_LEFT = 24.8;
const SMALL_BUDGET = 1;
const ALREADY_RESERVED = 0.8;
const OLD_RESERVED = 1;
const TWO_THIRDS = 2 / 3;
const TRUNCATED_TWO_THIRDS = 0.666666;
const REMAINDER_AFTER_WANTED = 0.33;

describe('reserving a repository budget', () => {
  const db = useMigratedDatabase();
  const month = currentBudgetMonth({ now: new Date() });

  const seedRepo = (columns?: BudgetColumns) => seedBudgetRepo({ db, columns });
  const readRepo = ({ repoId }: { repoId: number }) => readBudgetRepo({ db, repoId });

  it('reserves the wanted amount and adds it to reserved', async () => {
    const repoId = await seedRepo({ monthly_budget: MONTHLY_BUDGET });

    const reservation = await repoManager.reserveBudget({ db, repoId, wanted: WANTED });

    expect(reservation).toEqual({ reserved: WANTED, month });
    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpent: 0,
      budgetReserved: WANTED,
    });
  });

  it('reserves the remainder when less than wanted is left', async () => {
    const repoId = await seedRepo({
      monthly_budget: MONTHLY_BUDGET,
      budget_month: month,
      budget_spent: NEARLY_SPENT,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wanted: WANTED });

    expect(reservation).toEqual({ reserved: MONTHLY_BUDGET - NEARLY_SPENT, month });
    expect(await readRepo({ repoId })).toMatchObject({
      budgetSpent: NEARLY_SPENT,
      budgetReserved: MONTHLY_BUDGET - NEARLY_SPENT,
    });
  });

  it('refuses when less than the minimum is left', async () => {
    const repoId = await seedRepo({
      monthly_budget: MONTHLY_BUDGET,
      budget_month: month,
      budget_spent: TOO_LITTLE_LEFT,
    });
    const before = await readRepo({ repoId });

    const reservation = await repoManager.reserveBudget({ db, repoId, wanted: WANTED });

    expect(MONTHLY_BUDGET - TOO_LITTLE_LEFT).toBeLessThan(MIN_SESSION_RESERVATION);
    expect(reservation).toBeNull();
    expect(await readRepo({ repoId })).toEqual(before);
  });

  it('refuses when the committed amount already exceeds the budget', async () => {
    const repoId = await seedRepo({
      monthly_budget: SMALL_BUDGET,
      budget_month: month,
      budget_spent: SMALL_BUDGET,
      budget_reserved: SMALL_BUDGET,
    });

    expect(await repoManager.reserveBudget({ db, repoId, wanted: WANTED })).toBeNull();
  });

  it('counts what is already reserved as committed', async () => {
    const repoId = await seedRepo({
      monthly_budget: SMALL_BUDGET,
      budget_month: month,
      budget_reserved: ALREADY_RESERVED,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wanted: WANTED });

    expect(reservation).toBeNull();
    expect((await readRepo({ repoId })).budgetReserved).toBe(ALREADY_RESERVED);
  });

  it('refuses an unknown repo', async () => {
    const reservation = await repoManager.reserveBudget({
      db,
      repoId: UNKNOWN_REPO_ID,
      wanted: WANTED,
    });

    expect(reservation).toBeNull();
  });

  it('uses the default budget when none is set', async () => {
    const repoId = await seedRepo({
      monthly_budget: null,
      budget_month: month,
      budget_spent: DEFAULT_MONTHLY_BUDGET - SMALL_BUDGET,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wanted: WANTED });
    const next = await repoManager.reserveBudget({ db, repoId, wanted: SMALL_BUDGET });

    expect(reservation?.reserved).toBe(WANTED);
    expect(next?.reserved).toBe(REMAINDER_AFTER_WANTED);
  });

  it('reserves what the column can hold, rounded down', async () => {
    const repoId = await seedRepo();

    const reservation = await repoManager.reserveBudget({ db, repoId, wanted: TWO_THIRDS });

    expect(reservation?.reserved).toBe(TRUNCATED_TWO_THIRDS);
    expect((await readRepo({ repoId })).budgetReserved).toBe(TRUNCATED_TWO_THIRDS);
  });

  it('resets the counters in a new month', async () => {
    const repoId = await seedRepo({
      monthly_budget: MONTHLY_BUDGET,
      budget_month: OLD_MONTH,
      budget_spent: MONTHLY_BUDGET,
      budget_reserved: OLD_RESERVED,
    });

    const reservation = await repoManager.reserveBudget({ db, repoId, wanted: WANTED });

    expect(reservation).toEqual({ reserved: WANTED, month });
    expect(await readRepo({ repoId })).toMatchObject({
      budgetMonth: month,
      budgetSpent: 0,
      budgetReserved: WANTED,
    });
  });
});
