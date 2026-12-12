import { RepoStatusSchema } from '@agent-factory/contracts';
import type { RepoStatus } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { NewRepo, Repo, RepoCheck, RepoConfigPatch } from '../entities/repo.ts';
import { DbTables } from './db-tables.ts';

type NewRepoRow = {
  github_id: number;
  owner: string;
  name: string;
};

type RepoRow = Omit<NewRepoRow, 'github_id'> & {
  id: number;
  // int8 reaches us as a string.
  github_id: number | string;
  status: string;
  installation_id: number | string | null;
  default_branch: string | null;
  allowed_senders: string[];
  // pg decodes jsonb, so this arrives parsed.
  checks: RepoCheck[];
  created_at: Date;
  updated_at: Date;
};

const CONNECTED_STATUS: RepoStatus = 'connected';
const ALLOW_OWNER_SQL = `CASE WHEN ? = ANY(repos.allowed_senders)
  THEN repos.allowed_senders
  ELSE array_append(repos.allowed_senders, ?) END`;

// A JS array bound to `?` is expanded into a comma list, which breaks a `text[]` parameter, so each
// list travels as one JSON text and Postgres rebuilds the array. An empty list stays a text[].
const TEXT_ARRAY_SQL = 'ARRAY(SELECT jsonb_array_elements_text(?::jsonb))';
// Allow first, then disallow: the schema refuses a login in both, so the order only matters for
// a caller that skips it. DISTINCT and ORDER BY keep the stored list sorted, with no duplicates.
const EDIT_SENDERS_SQL = `ARRAY(SELECT DISTINCT sender
  FROM unnest(repos.allowed_senders || ${TEXT_ARRAY_SQL}) AS sender
  WHERE sender <> ALL(${TEXT_ARRAY_SQL})
  ORDER BY sender)`;

const transform = ({ repo }: { repo: NewRepo }): NewRepoRow => ({
  github_id: repo.githubId,
  owner: repo.owner,
  name: repo.name,
});

const reverseTransform = ({ row }: { row: RepoRow }): Repo => ({
  id: row.id,
  githubId: Number(row.github_id),
  owner: row.owner,
  name: row.name,
  status: RepoStatusSchema.parse(row.status),
  installationId: row.installation_id === null ? null : Number(row.installation_id),
  defaultBranch: row.default_branch,
  allowedSenders: row.allowed_senders,
  checks: row.checks,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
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
// column the patch does not name is left alone. Null: no such repo.
export const updateConfig = async ({
  db,
  repoId,
  patch,
}: {
  db: DbExecutor;
  repoId: number;
  patch: RepoConfigPatch;
}): Promise<Repo | null> => {
  const editsSenders = patch.allow !== undefined || patch.disallow !== undefined;
  const [row] = await db(DbTables.Repos)
    .where({ id: repoId })
    .update({
      ...(editsSenders && {
        allowed_senders: db.raw(EDIT_SENDERS_SQL, [
          JSON.stringify(patch.allow ?? []),
          JSON.stringify(patch.disallow ?? []),
        ]),
      }),
      ...(patch.checks && { checks: JSON.stringify(patch.checks) }),
      updated_at: db.fn.now(),
    })
    .returning<RepoRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};
