import type { Currency } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { effectiveMonthlyBudget, effectiveRunCap } from '../entities/budget.ts';
import type { Repo, RepoCheck, RepoConfigPatch } from '../entities/repo.ts';
import { RepoNotFoundError } from '../errors/errors.ts';
import { repoManager } from '../managers/index.ts';

// The budgets are the effective values, so a repo on the default reads as the default's amount, in
// the repo's currency.
export type RepoConfigView = {
  repoId: number;
  allowedSenders: string[];
  checks: RepoCheck[];
  allowedHosts: string[];
  runCap: number;
  runCapIsDefault: boolean;
  monthlyBudget: number;
  monthlyBudgetIsDefault: boolean;
  currency: Currency;
};

const viewOf = ({ repo }: { repo: Repo }): RepoConfigView => ({
  repoId: repo.id,
  allowedSenders: repo.allowedSenders,
  checks: repo.checks,
  allowedHosts: repo.allowedHosts,
  runCap: effectiveRunCap({ runCap: repo.runCap }),
  runCapIsDefault: repo.runCap === null,
  monthlyBudget: effectiveMonthlyBudget({ monthlyBudget: repo.monthlyBudget }),
  monthlyBudgetIsDefault: repo.monthlyBudget === null,
  currency: repo.currency,
});

export const findRepoConfig = async ({
  db,
  repoId,
}: {
  db: Knex;
  repoId: number;
}): Promise<RepoConfigView> => {
  const repo = await repoManager.findOne({ db, repoId });

  if (!repo) {
    throw new RepoNotFoundError({ repoId });
  }

  return viewOf({ repo });
};

export const updateRepoConfig = async ({
  db,
  repoId,
  patch,
}: {
  db: Knex;
  repoId: number;
  patch: RepoConfigPatch;
}): Promise<RepoConfigView> => {
  const repo = await repoManager.updateConfig({ db, repoId, patch });

  if (!repo) {
    throw new RepoNotFoundError({ repoId });
  }

  return viewOf({ repo });
};
