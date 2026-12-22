import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { TelegramState, TelegramStatePatch } from '../entities/telegram-state.ts';
import { DbTables } from './db-tables.ts';

type StateRow = {
  id: number;
  selected_repo_id: number | null;
  // int8 reaches us as a string.
  notified_event_id: number | string | null;
};

const STATE_ROW_ID = 1;

export const findOne = async ({ db }: { db: DbExecutor }): Promise<TelegramState> => {
  const row = await db<StateRow>(DbTables.TelegramState).where({ id: STATE_ROW_ID }).first();
  const notifiedEventId = row?.notified_event_id ?? null;

  return {
    selectedRepoId: row?.selected_repo_id ?? null,
    notifiedEventId: notifiedEventId === null ? null : Number(notifiedEventId),
  };
};

// An upsert on the one id: the migration seeds the row, but a missing row must not turn a write
// into a silent no-op. Fields the patch leaves out stay as stored.
export const updateOne = async ({
  db,
  patch,
}: {
  db: DbExecutor;
  patch: TelegramStatePatch;
}): Promise<void> => {
  const changes = {
    ...(patch.selectedRepoId !== undefined && { selected_repo_id: patch.selectedRepoId }),
    ...(patch.notifiedEventId !== undefined && { notified_event_id: patch.notifiedEventId }),
  };

  await db(DbTables.TelegramState)
    .insert({ id: STATE_ROW_ID, ...changes })
    .onConflict('id')
    .merge({ ...changes, updated_at: db.fn.now() });
};
