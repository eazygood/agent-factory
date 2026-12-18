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

const DEFAULT_MONTHLY_BUDGET_USD = 25;
const DEFAULT_RUN_CAP_USD = 2;
const FIRST_SESSION = 1;
const SPENT_USD = 3.2;
const OWN_MONTHLY_BUDGET_USD = 10;
const LAST_MONTH_SPENT_USD = 24.9;
const MONTH_MOSTLY_SPENT_USD = 24.8;
const MINIMUM_LEFT_SPENT_USD = 24.75;
const SMALL_BUDGET_NEARLY_SPENT_USD = 9.750001;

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
    await seedRepoWith({ columns: { budget_month: month, budget_spent_usd: SPENT_USD } });

    expect(await readRepoBudget()).toEqual({
      monthlyBudgetUsd: DEFAULT_MONTHLY_BUDGET_USD,
      spentUsd: SPENT_USD,
      reservedUsd: 0,
      usedUp: false,
    });
  });

  it("shows the repo's own monthly budget and what is reserved", async () => {
    await seedRepoWith({
      columns: {
        monthly_budget_usd: OWN_MONTHLY_BUDGET_USD,
        budget_month: month,
        budget_reserved_usd: SPENT_USD,
      },
    });

    expect(await readRepoBudget()).toEqual({
      monthlyBudgetUsd: OWN_MONTHLY_BUDGET_USD,
      spentUsd: 0,
      reservedUsd: SPENT_USD,
      usedUp: false,
    });
  });

  it('shows a repo that never reserved as unspent', async () => {
    await seedRepoWith({ columns: {} });

    expect(await readRepoBudget()).toEqual({
      monthlyBudgetUsd: DEFAULT_MONTHLY_BUDGET_USD,
      spentUsd: 0,
      reservedUsd: 0,
      usedUp: false,
    });
  });

  it("last month's spend reads as zero", async () => {
    await seedRepoWith({
      columns: {
        budget_month: monthBefore({ now: new Date() }),
        budget_spent_usd: LAST_MONTH_SPENT_USD,
        budget_reserved_usd: SPENT_USD,
      },
    });

    expect(await readRepoBudget()).toEqual({
      monthlyBudgetUsd: DEFAULT_MONTHLY_BUDGET_USD,
      spentUsd: 0,
      reservedUsd: 0,
      usedUp: false,
    });
  });

  it.each([
    ['less than the minimum left', {}, MONTH_MOSTLY_SPENT_USD, true],
    ['exactly the minimum left', {}, MINIMUM_LEFT_SPENT_USD, false],
    [
      'a money unit less than the minimum left in a smaller budget',
      { monthly_budget_usd: OWN_MONTHLY_BUDGET_USD },
      SMALL_BUDGET_NEARLY_SPENT_USD,
      true,
    ],
  ])('a repo with %s', async (_label, budgetColumns, spentUsd, usedUp) => {
    await seedRepoWith({
      columns: { ...budgetColumns, budget_month: month, budget_spent_usd: spentUsd },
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

    expect(card?.currentRun?.runCapUsd).toBe(DEFAULT_RUN_CAP_USD);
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

    expect(tickets.map((card) => card.currentRun?.runCapUsd)).toEqual([null, null]);
    expect(tickets.map((card) => card.currentRun?.status).sort()).toEqual(['queued', 'running']);
  });
});
