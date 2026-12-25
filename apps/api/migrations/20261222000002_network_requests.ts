import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const REQUEST_STATUSES = ['pending', 'allowed', 'denied'];

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.createTable('network_requests', (table) => {
    table.bigIncrements('id');
    table.integer('run_id').notNullable().references('id').inTable('runs').onDelete('CASCADE');
    table
      .integer('ticket_id')
      .notNullable()
      .references('id')
      .inTable('tickets')
      .onDelete('CASCADE');
    table.text('host').notNullable();
    table.text('status').notNullable().defaultTo('pending').checkIn(REQUEST_STATUSES);
    table.text('decided_by').nullable();
    table.timestamp('decided_at', { useTz: true }).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.raw('now()'));
    table.unique(['run_id', 'host']);
    table.index('ticket_id');
  });
};

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.dropTable('network_requests');
};
