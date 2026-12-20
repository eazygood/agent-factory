import { BoardSchema, RepoListSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { createSimulatedAgent } from '../../src/adapters/simulated-agent-adapter.ts';
import { currentBudgetMonth } from '../../src/entities/budget.ts';
import * as budgetManager from '../../src/managers/budget-manager.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { useApiApp } from '../support/api-app.ts';
import { startBudgetRun } from '../support/budget-run-fixtures.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { seedBudgetRepo } from '../support/repo-budget-fixtures.ts';
import type { BudgetColumns } from '../support/repo-budget-fixtures.ts';

const DEFAULT_MONTHLY_BUDGET = 25;
const DEFAULT_RUN_CAP = 2;
const FIRST_SESSION = 1;
const SPENT = 3.2;
const OWN_MONTHLY_BUDGET = 10;
const LAST_MONTH_SPENT = 24.9;
const MONTH_MOSTLY_SPENT = 24.8;
const MINIMUM_LEFT_SPENT = 24.75;
const SMALL_BUDGET_NEARLY_SPENT = 9.750001;

const monthBefore = ({ now }: { now: Date }): string =>
  currentBudgetMonth({
    now: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
  });

describe('repository budgets and run caps on the board', () => {
  const { app } = useApiApp();
  const db = () => app().db;
  const month = currentBudgetMonth({ now: new Date() });

  const seedRepoWith = ({ columns }: { columns: BudgetColumns }) =>
    seedBudgetRepo({ db: db(), columns });

  const readRepoBudget = async () => {
    const { repos } = RepoListSchema.parse((await app().inject({ url: '/api/repos' })).json());

    return repos[0]?.budget;
  };

  it("GET /repos returns each repo's budget", async () => {
    await seedRepoWith({ columns: { budget_month: month, budget_spent: SPENT } });

    expect(await readRepoBudget()).toEqual({
      monthlyBudget: DEFAULT_MONTHLY_BUDGET,
      spent: SPENT,
      reserved: 0,
      currency: 'USD',
      usedUp: false,
    });
  });

  it("shows the repo's own monthly budget and what is reserved", async () => {
    await seedRepoWith({
      columns: {
        monthly_budget: OWN_MONTHLY_BUDGET,
        budget_month: month,
        budget_reserved: SPENT,
      },
    });

    expect(await readRepoBudget()).toEqual({
      monthlyBudget: OWN_MONTHLY_BUDGET,
      spent: 0,
      reserved: SPENT,
      currency: 'USD',
      usedUp: false,
    });
  });

  it('shows a repo that never reserved as unspent', async () => {
    await seedRepoWith({ columns: {} });

    expect(await readRepoBudget()).toEqual({
      monthlyBudget: DEFAULT_MONTHLY_BUDGET,
      spent: 0,
      reserved: 0,
      currency: 'USD',
      usedUp: false,
    });
  });

  it("last month's spend reads as zero", async () => {
    await seedRepoWith({
      columns: {
        budget_month: monthBefore({ now: new Date() }),
        budget_spent: LAST_MONTH_SPENT,
        budget_reserved: SPENT,
      },
    });

    expect(await readRepoBudget()).toEqual({
      monthlyBudget: DEFAULT_MONTHLY_BUDGET,
      spent: 0,
      reserved: 0,
      currency: 'USD',
      usedUp: false,
    });
  });

  it.each([
    ['less than the minimum left', {}, MONTH_MOSTLY_SPENT, true],
    ['exactly the minimum left', {}, MINIMUM_LEFT_SPENT, false],
    [
      'a money unit less than the minimum left in a smaller budget',
      { monthly_budget: OWN_MONTHLY_BUDGET },
      SMALL_BUDGET_NEARLY_SPENT,
      true,
    ],
  ])('a repo with %s', async (_label, budgetColumns, spent, usedUp) => {
    await seedRepoWith({
      columns: { ...budgetColumns, budget_month: month, budget_spent: spent },
    });

    expect((await readRepoBudget())?.usedUp).toBe(usedUp);
  });

  it("a card's current run carries its cap", async () => {
    const { runId, workerId, repoId } = await startBudgetRun({ db: db() });

    await budgetManager.reserveSession({
      db: db(),
      runId,
      workerId,
      repoId,
      sessionNumber: FIRST_SESSION,
    });

    const [card] = BoardSchema.parse((await app().inject({ url: '/api/tickets' })).json()).tickets;

    expect(card?.currentRun?.runCap).toBe(DEFAULT_RUN_CAP);
    expect(card?.currentRun?.currency).toBe('USD');
  });

  it('a simulated run, and a run that never reserved, have no cap', async () => {
    await intakeIssue({ db: db(), intake: sampleIntake({ number: 1 }) });
    await intakeIssue({ db: db(), intake: sampleIntake({ number: 2 }) });
    await claimNextRun({
      db: db(),
      workerId: 'worker-a',
      agent: createSimulatedAgent({ stepDelayMs: 0 }),
    });

    const { tickets } = BoardSchema.parse((await app().inject({ url: '/api/tickets' })).json());

    expect(tickets.map((card) => card.currentRun?.runCap)).toEqual([null, null]);
    expect(tickets.map((card) => card.currentRun?.status).sort()).toEqual(['queued', 'running']);
  });
});
