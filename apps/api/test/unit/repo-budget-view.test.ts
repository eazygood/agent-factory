import { describe, expect, it } from 'vitest';

import { DEFAULT_MONTHLY_BUDGET_USD, repoBudgetView } from '../../src/entities/budget.ts';
import type { Repo } from '../../src/entities/repo.ts';

const THIS_MONTH = '2026-12';
const LAST_MONTH = '2026-11';

type BudgetFacts = Pick<
  Repo,
  'monthlyBudgetUsd' | 'budgetMonth' | 'budgetSpentUsd' | 'budgetReservedUsd'
>;

const repoWith = (overrides: Partial<BudgetFacts> = {}): BudgetFacts => ({
  monthlyBudgetUsd: null,
  budgetMonth: THIS_MONTH,
  budgetSpentUsd: 0,
  budgetReservedUsd: 0,
  ...overrides,
});

const viewOf = (overrides: Partial<BudgetFacts> = {}) =>
  repoBudgetView({ repo: repoWith(overrides), month: THIS_MONTH });

describe('repoBudgetView', () => {
  it("shows this month's counters against the default budget", () => {
    expect(viewOf({ budgetSpentUsd: 3.2, budgetReservedUsd: 0.5 })).toEqual({
      monthlyBudgetUsd: DEFAULT_MONTHLY_BUDGET_USD,
      spentUsd: 3.2,
      reservedUsd: 0.5,
      usedUp: false,
    });
  });

  it("shows the repository's own budget in place of the default", () => {
    expect(viewOf({ monthlyBudgetUsd: 100 }).monthlyBudgetUsd).toBe(100);
  });

  it.each([
    ['last month', LAST_MONTH],
    ['no month yet', null],
  ])('reads the counters as zero when they belong to %s', (_label, budgetMonth) => {
    const view = viewOf({ budgetMonth, budgetSpentUsd: 24.9, budgetReservedUsd: 0.05 });

    expect(view).toMatchObject({ spentUsd: 0, reservedUsd: 0, usedUp: false });
  });

  it.each([
    ['the whole month is left', 25, 0, 0, false],
    ['exactly the minimum is left', 25, 24.75, 0, false],
    ['a cent less than the minimum is left', 25, 24.76, 0, true],
    ['one money unit less than the minimum is left', 10, 9.750001, 0, true],
    ['the minimum is left once reservations count', 25, 20, 4.75, false],
    ['reservations leave less than the minimum', 25, 20, 4.8, true],
    ['binary noise puts the sum a hair under the minimum', 0.35, 0.1, 0, false],
    ['binary noise again, over spent and reserved', 25, 24.6, 0.15, false],
    ['more is spent than the budget now allows', 25, 30, 0, true],
  ])(
    'sets usedUp from the minimum a session needs: %s',
    (_label, budget, spent, reserved, usedUp) => {
      const view = viewOf({
        monthlyBudgetUsd: budget,
        budgetSpentUsd: spent,
        budgetReservedUsd: reserved,
      });

      expect(view.usedUp).toBe(usedUp);
    },
  );
});
