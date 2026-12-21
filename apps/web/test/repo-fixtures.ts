import type { RepoBudget, RepoView } from '@agent-factory/contracts';

// A repository part way through a month on the default $25 budget.
export const buildRepoBudget = (overrides: Partial<RepoBudget> = {}): RepoBudget => ({
  monthlyBudget: 25,
  spent: 3.2,
  reserved: 0,
  currency: 'USD',
  usedUp: false,
  ...overrides,
});

export const buildRepoView = (overrides: Partial<RepoView> = {}): RepoView => ({
  id: 1,
  githubId: 101,
  owner: 'demo',
  name: 'async-utils',
  status: 'connected',
  budget: buildRepoBudget(),
  ...overrides,
});
