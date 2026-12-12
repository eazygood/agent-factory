import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('runs', (table) => {
    table.timestamp('heartbeat_at', { useTz: true }).nullable();
  });
  // The sweep reads only running runs, by agent and by how stale the heartbeat is.
  await knex.raw(
    "CREATE INDEX runs_running_heartbeat ON runs (agent, heartbeat_at) WHERE status = 'running'",
  );
};

export const down = async (knex: Knex): Promise<void> => {
  await knex.raw('DROP INDEX runs_running_heartbeat');
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumn('heartbeat_at');
  });
};
