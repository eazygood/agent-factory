import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { countRows } from '../support/db-reads.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { insertDraftRow, insertRepoId } from '../support/telegram-table-fixtures.ts';

const TELEGRAM_MIGRATION = '20261219000001_telegram.ts';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const TELEGRAM_TABLES = [DbTables.TelegramUpdates, DbTables.TelegramDrafts, DbTables.TelegramState];

describe('telegram tables schema', () => {
  const db = useMigratedDatabase();

  it('refuses a draft status nobody declared', async () => {
    const repoId = await insertRepoId({ db });

    await expect(insertDraftRow({ db, repoId, status: 'paused' as never })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('refuses a draft for a repo that does not exist', async () => {
    await expect(insertDraftRow({ db, repoId: 999 })).rejects.toMatchObject({
      code: FOREIGN_KEY_VIOLATION,
    });
  });

  it('refuses a second state row', async () => {
    await expect(db(DbTables.TelegramState).insert({ id: 2 })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await db(DbTables.TelegramState).insert({ id: 1 });
    await expect(db(DbTables.TelegramState).insert({ id: 1 })).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
    });
  });

  it('deletes a repo with its drafts and forgets it as the selected repo', async () => {
    const repoId = await insertRepoId({ db });

    await insertDraftRow({ db, repoId });
    await db(DbTables.TelegramState).insert({ id: 1, selected_repo_id: repoId });
    await db(DbTables.Repos).where({ id: repoId }).delete();

    expect(await countRows({ db, table: DbTables.TelegramDrafts })).toBe(0);
    expect(await db(DbTables.TelegramState).pluck('selected_repo_id')).toEqual([null]);
  });

  it('steps down by dropping the three tables and comes back up with the state row seeded', async () => {
    try {
      await db.migrate.down({ name: TELEGRAM_MIGRATION });

      for (const table of TELEGRAM_TABLES) {
        expect(await db.schema.hasTable(table)).toBe(false);
      }
    } finally {
      await db.migrate.latest();
    }

    for (const table of TELEGRAM_TABLES) {
      expect(await db.schema.hasTable(table)).toBe(true);
    }
    expect(await db(DbTables.TelegramState).pluck('id')).toEqual([1]);
  });
});
