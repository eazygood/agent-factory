import type { Knex } from 'knex';

import type { Repo } from '../../entities/repo.ts';
import type { TelegramContext } from '../../entities/telegram.ts';
import * as repoManager from '../repo-manager.ts';
import * as telegramStateManager from '../telegram-state-manager.ts';

export const repoSlugOf = ({ repo }: { repo: Pick<Repo, 'owner' | 'name'> }): string =>
  `${repo.owner}/${repo.name}`;

const isSameRepo = ({
  repo,
  wanted,
}: {
  repo: Repo;
  wanted: { owner: string; name: string };
}): boolean =>
  repo.owner.toLowerCase() === wanted.owner.toLowerCase() &&
  repo.name.toLowerCase() === wanted.name.toLowerCase();

// The repo the owner chose with /repo if it is still connected, else the configured default if it
// is connected. The choice is null before the first /repo and after its repo is deleted. GitHub
// names ignore case, and the setting keeps the case the owner typed.
export const findSelectedRepo = async ({
  db,
  ctx,
}: {
  db: Knex;
  ctx: TelegramContext;
}): Promise<Repo | null> => {
  const { selectedRepoId } = await telegramStateManager.findOne({ db });
  const selected =
    selectedRepoId === null ? null : await repoManager.findOne({ db, repoId: selectedRepoId });

  if (selected?.status === 'connected') {
    return selected;
  }

  const { defaultRepo } = ctx;

  if (!defaultRepo) {
    return null;
  }

  const repos = await repoManager.findMany({ db });

  return (
    repos.find(
      (repo) => repo.status === 'connected' && isSameRepo({ repo, wanted: defaultRepo }),
    ) ?? null
  );
};
