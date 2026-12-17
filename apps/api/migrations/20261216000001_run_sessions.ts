import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const SESSION_COLUMNS = ['sessions_started', 'claim_count', 'pushed_commits', 'usage_incomplete'];

// Not null with defaults, so existing rows need no backfill. A run claimed before this migration
// reads 0 claims and 0 sessions: the counts only cover claims made after it.
export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.integer('sessions_started').notNullable().defaultTo(0);
    table.integer('claim_count').notNullable().defaultTo(0);
    table.specificType('pushed_commits', 'text[]').notNullable().defaultTo('{}');
    table.boolean('usage_incomplete').notNullable().defaultTo(false);
  });
};

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumns(...SESSION_COLUMNS);
  });
};
