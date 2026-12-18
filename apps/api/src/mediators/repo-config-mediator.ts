import type { Knex } from 'knex';

import { effectiveMonthlyBudgetUsd, effectiveRunCapUsd } from '../entities/budget.ts';
import type { RepoCheck, RepoConfigPatch } from '../entities/repo.ts';
import { RepoNotFoundError } from '../errors/errors.ts';
import { repoManager } from '../managers/index.ts';

// The budgets are the effective values, so a repo on the default reads as the default's amount.
export type RepoConfigView = {
  repoId: number;
  allowedSenders: string[];
  checks: RepoCheck[];
  runCapUsd: number;
  runCapIsDefault: boolean;
  monthlyBudgetUsd: number;
  monthlyBudgetIsDefault: boolean;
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

  return {
    repoId: repo.id,
    allowedSenders: repo.allowedSenders,
    checks: repo.checks,
    runCapUsd: effectiveRunCapUsd({ runCapUsd: repo.runCapUsd }),
    runCapIsDefault: repo.runCapUsd === null,
    monthlyBudgetUsd: effectiveMonthlyBudgetUsd({ monthlyBudgetUsd: repo.monthlyBudgetUsd }),
    monthlyBudgetIsDefault: repo.monthlyBudgetUsd === null,
  };
};
