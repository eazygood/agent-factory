import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { DbTables } from './db-tables.ts';

const OLDER_THAN_DAYS_SQL = 'now() - make_interval(days => ?)';

// The primary key decides a repeated update, never a read first. False means it was already
// handled.
export const createOne = async ({
  db,
  updateId,
}: {
  db: DbExecutor;
  updateId: number;
}): Promise<boolean> => {
  const rows = await db(DbTables.TelegramUpdates)
    .insert({ update_id: updateId })
    .onConflict('update_id')
    .ignore()
    .returning<{ update_id: string }[]>('update_id');

  return rows.length > 0;
};

export const deleteManyOlderThan = ({
  db,
  days,
}: {
  db: DbExecutor;
  days: number;
}): Promise<number> =>
  db(DbTables.TelegramUpdates)
    .where('received_at', '<', db.raw(OLDER_THAN_DAYS_SQL, [days]))
    .delete();
