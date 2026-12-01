import type { Knex } from 'knex';

import type { NewRepo, Repo } from '../entities/repo.ts';
import * as repoRepository from '../repositories/repo-repository.ts';

// The one way other managers reach repos, so the table has a single owner even
// while every call only passes through.
export const upsertOne = ({ db, repo }: { db: Knex; repo: NewRepo }): Promise<Repo> =>
  repoRepository.upsertOne({ db, repo });

export const findMany = ({ db }: { db: Knex }): Promise<Repo[]> => repoRepository.findMany({ db });
