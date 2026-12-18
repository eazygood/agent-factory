import type { Knex } from 'knex';

import * as repoBudgetRepository from '../repositories/repo-budget-repository.ts';

// Both run inside the caller's transaction, next to the write on the run row; the repo's counters
// never move on their own.
export const reserveBudget = ({
  db,
  repoId,
  wantedUsd,
}: {
  db: Knex;
  repoId: number;
  wantedUsd: number;
}): Promise<{ reservedUsd: number; month: string } | null> =>
  repoBudgetRepository.reserveBudget({ db, repoId, wantedUsd });

export const releaseBudget = ({
  db,
  repoId,
  month,
  reservedUsd,
  chargeUsd,
}: {
  db: Knex;
  repoId: number;
  month: string;
  reservedUsd: number;
  chargeUsd: number;
}): Promise<void> =>
  repoBudgetRepository.releaseBudget({ db, repoId, month, reservedUsd, chargeUsd });
