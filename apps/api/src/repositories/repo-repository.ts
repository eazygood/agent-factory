import type { RepoStatus } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { NewRepo, Repo, RepoConfigPatch } from '../entities/repo.ts';
import { DbTables } from './db-tables.ts';
import { reverseTransform } from './repo-row.ts';
import type { RepoRow } from './repo-row.ts';

type NewRepoRow = {
  github_id: number;
  owner: string;
  name: string;
};

const CONNECTED_STATUS: RepoStatus = 'connected';
const ALLOW_OWNER_SQL = `CASE WHEN ? = ANY(repos.allowed_senders)
  THEN repos.allowed_senders
  ELSE array_append(repos.allowed_senders, ?) END`;

// A JS array bound to `?` is expanded into a comma list, which breaks a `text[]` parameter, so each
// list travels as one JSON text and Postgres rebuilds the array. An empty list stays a text[].
const TEXT_ARRAY_SQL = 'ARRAY(SELECT jsonb_array_elements_text(?::jsonb))';
// Adds first, then removes: the schema refuses a value in both lists, so the order only matters for
// a caller that skips it. DISTINCT and ORDER BY keep the stored list sorted, with no duplicates.
const EDIT_LIST_SQL = `ARRAY(SELECT DISTINCT item
  FROM unnest(?? || ${TEXT_ARRAY_SQL}) AS item
  WHERE item <> ALL(${TEXT_ARRAY_SQL})
  ORDER BY item)`;

// Undefined when the patch names neither list, so the column is left alone.
const editedList = ({
  db,
  column,
  add,
  remove,
}: {
  db: DbExecutor;
  column: string;
  add: string[] | undefined;
  remove: string[] | undefined;
}) =>
  add || remove
    ? db.raw(EDIT_LIST_SQL, [column, JSON.stringify(add ?? []), JSON.stringify(remove ?? [])])
    : undefined;

const transform = ({ repo }: { repo: NewRepo }): NewRepoRow => ({
  github_id: repo.githubId,
  owner: repo.owner,
  name: repo.name,
});

// GitHub renames repos but never reuses the id, so the id is the identity and owner and
// name follow it.
export const upsertOne = async ({ db, repo }: { db: DbExecutor; repo: NewRepo }): Promise<Repo> => {
  const [row] = await db(DbTables.Repos)
    .insert(transform({ repo }))
    .onConflict('github_id')
    .merge({ owner: repo.owner, name: repo.name, updated_at: db.fn.now() })
    .returning<RepoRow[]>('*');

  return reverseTransform({ row: row! });
};

// One statement, so the unique github_id decides and no caller reads first. The CASE appends the
// owner only when it is absent, which keeps a redelivery from stacking duplicates and keeps the
// senders an operator already allowed.
export const upsertConnected = async ({
  db,
  repo,
  installationId,
  owner,
}: {
  db: DbExecutor;
  repo: NewRepo;
  installationId: number;
  owner: string;
}): Promise<Repo> => {
  const [row] = await db(DbTables.Repos)
    .insert({
      ...transform({ repo }),
      status: CONNECTED_STATUS,
      installation_id: installationId,
      allowed_senders: [owner],
    })
    .onConflict('github_id')
    .merge({
      owner: repo.owner,
      name: repo.name,
      installation_id: installationId,
      status: CONNECTED_STATUS,
      allowed_senders: db.raw(ALLOW_OWNER_SQL, [owner, owner]),
      updated_at: db.fn.now(),
    })
    .returning<RepoRow[]>('*');

  return reverseTransform({ row: row! });
};

// githubIds null: every repo of the installation. Only rows already tied to this installation
// change, so a stale event never reaches a repo another installation has taken over.
export const updateManyStatus = ({
  db,
  installationId,
  githubIds,
  status,
}: {
  db: DbExecutor;
  installationId: number;
  githubIds: number[] | null;
  status: RepoStatus;
}): Promise<number> => {
  const query = db(DbTables.Repos).where({ installation_id: installationId });

  if (githubIds) {
    void query.whereIn('github_id', githubIds);
  }

  return query.update({ status, updated_at: db.fn.now() });
};

export const findOneByGithubId = async ({
  db,
  githubId,
}: {
  db: DbExecutor;
  githubId: number;
}): Promise<Repo | null> => {
  const row = await db<RepoRow>(DbTables.Repos).where({ github_id: githubId }).first();

  return row ? reverseTransform({ row }) : null;
};

export const findOne = async ({
  db,
  repoId,
}: {
  db: DbExecutor;
  repoId: number;
}): Promise<Repo | null> => {
  const row = await db<RepoRow>(DbTables.Repos).where({ id: repoId }).first();

  return row ? reverseTransform({ row }) : null;
};

export const findMany = async ({ db }: { db: DbExecutor }): Promise<Repo[]> => {
  const rows = await db<RepoRow>(DbTables.Repos).orderBy([{ column: 'owner' }, { column: 'name' }]);

  return rows.map((row) => reverseTransform({ row }));
};

// One statement, so concurrent patches queue on the row lock and each edits the latest list. A
// column the patch does not name is left alone, and a budget it names as null is reset. Null back:
// no such repo.
export const updateConfig = async ({
  db,
  repoId,
  patch,
}: {
  db: DbExecutor;
  repoId: number;
  patch: RepoConfigPatch;
}): Promise<Repo | null> => {
  const senders = editedList({
    db,
    column: 'repos.allowed_senders',
    add: patch.allow,
    remove: patch.disallow,
  });
  const hosts = editedList({
    db,
    column: 'repos.allowed_hosts',
    add: patch.allowHosts,
    remove: patch.disallowHosts,
  });
  const [row] = await db(DbTables.Repos)
    .where({ id: repoId })
    .update({
      ...(senders && { allowed_senders: senders }),
      ...(hosts && { allowed_hosts: hosts }),
      ...(patch.checks && { checks: JSON.stringify(patch.checks) }),
      ...(patch.runCap !== undefined && { run_cap: patch.runCap }),
      ...(patch.monthlyBudget !== undefined && { monthly_budget: patch.monthlyBudget }),
      updated_at: db.fn.now(),
    })
    .returning<RepoRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};
