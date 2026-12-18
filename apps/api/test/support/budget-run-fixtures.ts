import type { Knex } from 'knex';

import * as repoManager from '../../src/managers/repo-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import * as ticketManager from '../../src/managers/ticket-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import type { BudgetColumns } from './repo-budget-fixtures.ts';
import { HEADLESS_WORKER, startHeadlessRun } from './run-lease-fixtures.ts';

export type BudgetRun = { runId: number; workerId: string; repoId: number };

// A claimed headless run; its repo's budget columns are set when the test names some.
export const startBudgetRun = async ({
  db,
  number,
  workerId = HEADLESS_WORKER,
  repoColumns,
}: {
  db: Knex;
  number?: number;
  workerId?: string;
  repoColumns?: BudgetColumns;
}): Promise<BudgetRun> => {
  const { ticketId, runId } = await startHeadlessRun({ db, workerId, ...(number && { number }) });
  const ticket = await ticketManager.findOne({ db, ticketId });
  const repoId = ticket!.repoId;

  if (repoColumns) {
    await db(DbTables.Repos).where({ id: repoId }).update(repoColumns);
  }

  return { runId, workerId, repoId };
};

export const setRunCharged = ({
  db,
  runId,
  chargedUsd,
}: {
  db: Knex;
  runId: number;
  chargedUsd: number;
}): Promise<unknown> =>
  db(DbTables.Runs).where({ id: runId }).update({ budget_charged_usd: chargedUsd });

export const readBudget = async ({
  db,
  runId,
  repoId,
}: {
  db: Knex;
  runId: number;
  repoId: number;
}) => {
  const run = await runManager.findOne({ db, runId });
  const repo = await repoManager.findOne({ db, repoId });

  return { run: run!.budget, repo: repo! };
};
