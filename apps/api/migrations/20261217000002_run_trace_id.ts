import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const TRACE_ID_CHECK = 'runs_trace_id_format';

// Nullable, so existing runs need no backfill: a run claimed before this migration, or by a worker
// with tracing off, has no trace. The claim sets it once and keeps it across later claims.
export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.text('trace_id').nullable();
  });
  await knex.raw(
    `ALTER TABLE runs ADD CONSTRAINT ${TRACE_ID_CHECK} CHECK (trace_id ~ '^[0-9a-f]{32}$')`,
  );
};

// Dropping the column drops its check with it.
export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumn('trace_id');
  });
};
