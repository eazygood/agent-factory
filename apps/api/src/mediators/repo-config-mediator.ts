import type { Knex } from 'knex';

import type { RepoCheck, RepoConfigPatch } from '../entities/repo.ts';
import { RepoNotFoundError } from '../errors/errors.ts';
import * as repoManager from '../managers/repo-manager.ts';

export type RepoConfigView = { repoId: number; allowedSenders: string[]; checks: RepoCheck[] };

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

  return { repoId: repo.id, allowedSenders: repo.allowedSenders, checks: repo.checks };
};
