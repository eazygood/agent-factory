import type { Knex } from 'knex';

import * as repoManager from '../../src/managers/repo-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';

const BUDGET_REPO = { githubId: 101, owner: 'demo', name: 'async-utils' };
const POLL_INTERVAL_MS = 10;
const BLOCKED_TIMEOUT_MS = 5_000;

export type BudgetColumns = {
  monthly_budget_usd?: number | null;
  budget_month?: string | null;
  budget_spent_usd?: number;
  budget_reserved_usd?: number;
};

export const seedBudgetRepo = async ({
  db,
  columns = {},
}: {
  db: Knex;
  columns?: BudgetColumns;
}): Promise<number> => {
  const repo = await repoManager.upsertOne({ db, repo: BUDGET_REPO });

  if (Object.keys(columns).length > 0) {
    await db(DbTables.Repos).where({ id: repo.id }).update(columns);
  }

  return repo.id;
};

export const readBudgetRepo = async ({ db, repoId }: { db: Knex; repoId: number }) => {
  const repo = await repoManager.findOne({ db, repoId });

  return repo!;
};

// The reserve statement starts with `WITH locked`; a backend waiting on a lock while running it is
// a reserve held back by another transaction's row lock.
const isReserveWaitingOnLock = async ({ db }: { db: Knex }): Promise<boolean> => {
  const result = await db.raw<{ rows: unknown[] }>(
    `SELECT 1 FROM pg_stat_activity
     WHERE datname = current_database() AND wait_event_type = 'Lock'
       AND query LIKE '%WITH locked AS%'`,
  );

  return result.rows.length > 0;
};

export const waitUntilReserveIsBlocked = async ({ db }: { db: Knex }): Promise<void> => {
  const deadline = Date.now() + BLOCKED_TIMEOUT_MS;

  while (!(await isReserveWaitingOnLock({ db }))) {
    if (Date.now() > deadline) {
      throw new Error('The second reserve never waited on the row lock');
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
};
