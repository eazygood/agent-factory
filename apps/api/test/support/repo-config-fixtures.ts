import type { Knex } from 'knex';

import type { Repo } from '../../src/entities/repo.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';

export const CONFIG_REPO = { githubId: 777, owner: 'factory-owner', name: 'gamma' };

const CONFIG_INSTALLATION_ID = 8001;

type StoredConfig = { allowed_senders: string[]; checks: unknown; updated_at: Date };

// A repo that never set a cap or a budget, as the config endpoint reports it.
export const DEFAULT_BUDGET_VIEW = {
  runCapUsd: 2,
  runCapIsDefault: true,
  monthlyBudgetUsd: 25,
  monthlyBudgetIsDefault: true,
};

export type StoredBudgets = { runCapUsd: number | null; monthlyBudgetUsd: number | null };

// A connected repo as installation intake leaves it: the owner is its only allowed sender.
export const seedConfigRepo = ({ db }: { db: Knex }): Promise<Repo> =>
  repoManager.upsertConnected({
    db,
    repo: CONFIG_REPO,
    installationId: CONFIG_INSTALLATION_ID,
    owner: CONFIG_REPO.owner,
  });

export const readStoredConfig = ({
  db,
  repoId,
}: {
  db: Knex;
  repoId: number;
}): Promise<StoredConfig> =>
  db(DbTables.Repos)
    .where({ id: repoId })
    .first<StoredConfig>('allowed_senders', 'checks', 'updated_at');

// Writes the columns directly, so a test starts from a state the endpoint could not produce.
export const storeConfig = ({
  db,
  repoId,
  allowedSenders,
  checks,
  updatedAt,
}: {
  db: Knex;
  repoId: number;
  allowedSenders?: string[];
  checks?: { name: string; command: string }[];
  updatedAt?: Date;
}) =>
  db(DbTables.Repos)
    .where({ id: repoId })
    .update({
      ...(allowedSenders && { allowed_senders: allowedSenders }),
      ...(checks && { checks: JSON.stringify(checks) }),
      ...(updatedAt && { updated_at: updatedAt }),
    });

// The columns as stored: null is the default, and numeric reaches us as a string.
export const readStoredBudgets = async ({
  db,
  repoId,
}: {
  db: Knex;
  repoId: number;
}): Promise<StoredBudgets> => {
  const row = await db(DbTables.Repos)
    .where({ id: repoId })
    .first<{ run_cap_usd: string | null; monthly_budget_usd: string | null }>(
      'run_cap_usd',
      'monthly_budget_usd',
    );
  const toNumber = (value: string | null) => (value === null ? null : Number(value));

  return {
    runCapUsd: toNumber(row.run_cap_usd),
    monthlyBudgetUsd: toNumber(row.monthly_budget_usd),
  };
};
