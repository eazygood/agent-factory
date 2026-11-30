import { z } from 'zod';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { NewRepo, Repo } from '../entities/repo.ts';
import { DbTables } from './db-tables.ts';

const RepoStatusSchema = z.literal('connected');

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
  created_at: Date;
  updated_at: Date;
};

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

export const findMany = async ({ db }: { db: DbExecutor }): Promise<Repo[]> => {
  const rows = await db<RepoRow>(DbTables.Repos).orderBy([{ column: 'owner' }, { column: 'name' }]);

  return rows.map((row) => reverseTransform({ row }));
};
