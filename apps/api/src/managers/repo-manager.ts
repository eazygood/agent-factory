import type { RepoStatus } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { NewRepo, Repo, RepoConfigPatch } from '../entities/repo.ts';
import * as repoBudgetRepository from '../repositories/repo-budget-repository.ts';
import * as repoRepository from '../repositories/repo-repository.ts';

// The one way other managers reach repos, so the table has a single owner even
// while every call only passes through.
export const upsertOne = ({ db, repo }: { db: Knex; repo: NewRepo }): Promise<Repo> =>
  repoRepository.upsertOne({ db, repo });

export const upsertConnected = ({
  db,
  repo,
  installationId,
  owner,
}: {
  db: Knex;
  repo: NewRepo;
  installationId: number;
  owner: string;
}): Promise<Repo> => repoRepository.upsertConnected({ db, repo, installationId, owner });

export const updateManyStatus = ({
  db,
  installationId,
  githubIds,
  status,
}: {
  db: Knex;
  installationId: number;
  githubIds: number[] | null;
  status: RepoStatus;
}): Promise<number> => repoRepository.updateManyStatus({ db, installationId, githubIds, status });

export const findOne = ({ db, repoId }: { db: Knex; repoId: number }): Promise<Repo | null> =>
  repoRepository.findOne({ db, repoId });

export const findOneByGithubId = ({
  db,
  githubId,
}: {
  db: Knex;
  githubId: number;
}): Promise<Repo | null> => repoRepository.findOneByGithubId({ db, githubId });

export const findMany = ({ db }: { db: Knex }): Promise<Repo[]> => repoRepository.findMany({ db });

export const updateConfig = ({
  db,
  repoId,
  patch,
}: {
  db: Knex;
  repoId: number;
  patch: RepoConfigPatch;
}): Promise<Repo | null> => repoRepository.updateConfig({ db, repoId, patch });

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
