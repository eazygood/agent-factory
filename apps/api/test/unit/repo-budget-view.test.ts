import { describe, expect, it } from 'vitest';

import { DEFAULT_MONTHLY_BUDGET, repoBudgetView } from '../../src/entities/budget.ts';
import type { Repo } from '../../src/entities/repo.ts';

const THIS_MONTH = '2026-12';
const LAST_MONTH = '2026-11';

type BudgetFacts = Pick<
  Repo,
  'monthlyBudget' | 'budgetMonth' | 'budgetSpent' | 'budgetReserved' | 'currency'
>;

const repoWith = (overrides: Partial<BudgetFacts> = {}): BudgetFacts => ({
  monthlyBudget: null,
  budgetMonth: THIS_MONTH,
  budgetSpent: 0,
  budgetReserved: 0,
  currency: 'USD',
  ...overrides,
});

const viewOf = (overrides: Partial<BudgetFacts> = {}) =>
  repoBudgetView({ repo: repoWith(overrides), month: THIS_MONTH });

describe('repoBudgetView', () => {
  it("shows this month's counters against the default budget", () => {
    expect(viewOf({ budgetSpent: 3.2, budgetReserved: 0.5 })).toEqual({
      monthlyBudget: DEFAULT_MONTHLY_BUDGET,
      spent: 3.2,
      reserved: 0.5,
      currency: 'USD',
      usedUp: false,
    });
  });

  it("carries the repository's currency, so the amounts are never shown without it", () => {
    expect(viewOf({ currency: 'USD' }).currency).toBe('USD');
  });

  it("shows the repository's own budget in place of the default", () => {
    expect(viewOf({ monthlyBudget: 100 }).monthlyBudget).toBe(100);
  });

  it.each([
    ['last month', LAST_MONTH],
    ['no month yet', null],
  ])('reads the counters as zero when they belong to %s', (_label, budgetMonth) => {
    const view = viewOf({ budgetMonth, budgetSpent: 24.9, budgetReserved: 0.05 });

    expect(view).toMatchObject({ spent: 0, reserved: 0, usedUp: false });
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
        monthlyBudget: budget,
        budgetSpent: spent,
        budgetReserved: reserved,
      });

      expect(view.usedUp).toBe(usedUp);
    },
  );
});
