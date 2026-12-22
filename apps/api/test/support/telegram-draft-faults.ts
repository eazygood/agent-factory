import type { Knex } from 'knex';

import { DbTables } from '../../src/repositories/db-tables.ts';

const TRIGGER_NAME = 'fail_draft_marked_created';

// The database refuses the move to 'created' until the returned function is called, which is how a
// test makes the write after GitHub's answer fail. Emptying the tables does not drop a trigger.
export const refuseDraftMarkedCreated = async ({
  db,
}: {
  db: Knex;
}): Promise<() => Promise<void>> => {
  await db.raw(
    `CREATE FUNCTION ${TRIGGER_NAME}() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN RAISE EXCEPTION 'draft write refused'; END $$`,
  );
  await db.raw(
    `CREATE TRIGGER ${TRIGGER_NAME} BEFORE UPDATE ON ${DbTables.TelegramDrafts}
     FOR EACH ROW WHEN (NEW.status = 'created') EXECUTE FUNCTION ${TRIGGER_NAME}()`,
  );

  return async () => {
    await db.raw(`DROP TRIGGER ${TRIGGER_NAME} ON ${DbTables.TelegramDrafts}`);
    await db.raw(`DROP FUNCTION ${TRIGGER_NAME}()`);
  };
};
