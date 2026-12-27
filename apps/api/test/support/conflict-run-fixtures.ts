import type { Knex } from 'knex';

import type { ClaimedRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { BASE_BRANCH, type GitSandbox } from './git-fixtures.ts';
import { claimConfiguredRun } from './github-run-fixtures.ts';
import { remoteRepo } from './review-run-fixtures.ts';

export const CONFLICT_FILE = 'README.md';
export const OURS_LINE = 'from the default branch';
export const THEIRS_LINE = 'from the pull request';

// A pull request branch and a default branch that each wrote `path` their own way since they split.
export const divergedRemote = async ({
  sandbox,
  path = CONFLICT_FILE,
  theirs = `${THEIRS_LINE}\n`,
  ours = `${OURS_LINE}\n`,
}: {
  sandbox: GitSandbox;
  path?: string;
  theirs?: string | Buffer;
  ours?: string | Buffer;
}) => {
  const remote = remoteRepo({ sandbox });

  await remote.openBranch();
  const tip = await remote.commit({ path, content: theirs });
  const head = await remote.commit({ path, content: ours, branch: BASE_BRANCH });

  return { remote, tip, head };
};

export const claimConflictRun = async ({ db }: { db: Knex }): Promise<ClaimedRun> => {
  const claim = await claimConfiguredRun({ db });

  await db(DbTables.Runs).where({ id: claim.run.id }).update({ resolves_conflicts: true });

  return { ...claim, run: { ...claim.run, resolvesConflicts: true } };
};
