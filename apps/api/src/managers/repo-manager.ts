import type { RepoStatus } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { NewRepo, Repo, RepoConfigPatch } from '../entities/repo.ts';
import * as repoRepository from '../repositories/repo-repository.ts';

// The budget reserve and release live in their own file, beside their own repository; they are
// re-exported here, so callers still reach them as repoManager.<name>.
export * from './repo-manager-budget.ts';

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
