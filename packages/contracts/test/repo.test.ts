import { describe, expect, it } from 'vitest';

import { RepoBudgetSchema, RepoListSchema, RepoViewSchema } from '../src/index.ts';

const BUDGET = {
  monthlyBudget: 25,
  spent: 3.2,
  reserved: 0.6667,
  currency: 'USD',
  usedUp: false,
};

const REPO = {
  id: 1,
  githubId: 101,
  owner: 'demo',
  name: 'async-utils',
  status: 'connected',
  budget: BUDGET,
};

describe('RepoBudgetSchema', () => {
  it('accepts a repository part way through its month', () => {
    expect(RepoBudgetSchema.parse(BUDGET)).toEqual(BUDGET);
  });

  it('accepts a repository that has spent and reserved nothing, or has used its month up', () => {
    const untouched = { ...BUDGET, spent: 0, reserved: 0 };
    const usedUp = { ...BUDGET, spent: 24.9, usedUp: true };

    expect(RepoBudgetSchema.parse(untouched)).toEqual(untouched);
    expect(RepoBudgetSchema.parse(usedUp)).toEqual(usedUp);
  });

  it.each([0, -1, '25', null])('rejects a monthlyBudget of %s', (monthlyBudget) => {
    expect(RepoBudgetSchema.safeParse({ ...BUDGET, monthlyBudget }).success).toBe(false);
  });

  it.each(['EUR', 'usd', null])('rejects a currency of %s', (currency) => {
    expect(RepoBudgetSchema.safeParse({ ...BUDGET, currency }).success).toBe(false);
  });

  it.each(['spent', 'reserved'])('rejects a negative %s', (field) => {
    expect(RepoBudgetSchema.safeParse({ ...BUDGET, [field]: -0.01 }).success).toBe(false);
  });

  it.each(['monthlyBudget', 'spent', 'reserved', 'currency', 'usedUp'])(
    'rejects a budget without %s',
    (field) => {
      const rest: Record<string, unknown> = { ...BUDGET };

      delete rest[field];

      expect(RepoBudgetSchema.safeParse(rest).success).toBe(false);
    },
  );

  it.each([undefined, null, 0, 'yes'])('rejects a usedUp of %s', (usedUp) => {
    expect(RepoBudgetSchema.safeParse({ ...BUDGET, usedUp }).success).toBe(false);
  });
});

describe('RepoViewSchema', () => {
  it('carries the repository budget', () => {
    expect(RepoViewSchema.parse(REPO)).toEqual(REPO);
  });

  it('rejects a repository without a budget', () => {
    const withoutBudget: Record<string, unknown> = { ...REPO };

    delete withoutBudget.budget;

    expect(RepoViewSchema.safeParse(withoutBudget).success).toBe(false);
  });

  it('is what a repository list holds', () => {
    expect(RepoListSchema.parse({ repos: [REPO] }).repos[0]?.budget).toEqual(BUDGET);
    expect(RepoListSchema.safeParse({ repos: [{ ...REPO, budget: null }] }).success).toBe(false);
  });
});
