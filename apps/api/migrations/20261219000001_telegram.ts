import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const DRAFT_STATUSES = ['pending', 'creating', 'created', 'cancelled'];
const STATE_ROW_ID = 1;

const now = (knex: Knex) => knex.raw('now()');

export const up = async (knex: Knex): Promise<void> => {
  // A row records that an update was handled, so the primary key is what refuses a repeat.
  await knex.schema.createTable('telegram_updates', (table) => {
    table.bigInteger('update_id').primary();
    table.timestamp('received_at', { useTz: true }).notNullable().defaultTo(now(knex));
  });

  await knex.schema.createTable('telegram_drafts', (table) => {
    table.increments('id');
    table.integer('repo_id').notNullable().references('id').inTable('repos').onDelete('CASCADE');
    table.text('title').notNullable();
    table.text('body').notNullable();
    table.text('status').notNullable().checkIn(DRAFT_STATUSES);
    table.integer('issue_number').nullable();
    table.timestamp('build_started_at', { useTz: true }).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(now(knex));
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(now(knex));
  });

  // The bot's settings and its notification cursor, in the one row the check allows.
  // notified_event_id has no foreign key: 0 means no event yet.
  await knex.schema.createTable('telegram_state', (table) => {
    table.smallint('id').primary();
    table
      .integer('selected_repo_id')
      .nullable()
      .references('id')
      .inTable('repos')
      .onDelete('SET NULL');
    table.bigInteger('notified_event_id').nullable();
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(now(knex));
  });
  await knex.raw(
    `ALTER TABLE telegram_state ADD CONSTRAINT telegram_state_single_row CHECK (id = ${STATE_ROW_ID})`,
  );
  await knex('telegram_state').insert({ id: STATE_ROW_ID });
};

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.dropTable('telegram_state');
  await knex.schema.dropTable('telegram_drafts');
  await knex.schema.dropTable('telegram_updates');
};
