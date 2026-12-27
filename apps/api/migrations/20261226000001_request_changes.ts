import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const REVIEW_CHECK = 'runs_review_complete';

// Nullable, so existing runs need no backfill: a run that answers no review has neither.
export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.bigInteger('review_id').nullable();
    table.text('reviewed_commit').nullable();
  });
  await knex.raw(
    `ALTER TABLE runs ADD CONSTRAINT ${REVIEW_CHECK}
       CHECK ((review_id IS NULL) = (reviewed_commit IS NULL))`,
  );
};

// Dropping the columns drops their check with them.
export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumn('review_id');
    table.dropColumn('reviewed_commit');
  });
};
