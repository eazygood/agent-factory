import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const ROUND_KIND_CHECK = 'runs_one_round_kind';

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.boolean('resolves_conflicts').notNullable().defaultTo(false);
  });
  await knex.raw(
    `ALTER TABLE runs ADD CONSTRAINT ${ROUND_KIND_CHECK}
       CHECK (NOT resolves_conflicts OR review_id IS NULL)`,
  );
};

// Dropping the column drops its check with it.
export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumn('resolves_conflicts');
  });
};
