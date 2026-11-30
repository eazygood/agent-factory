import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const REPO_STATUSES = ['connected'];
const TICKET_STAGES = ['queued', 'in_progress', 'done', 'failed'];
const RUN_STATUSES = ['queued', 'running', 'succeeded', 'failed'];
const EVENT_TYPES = [
  'ticket_created',
  'run_queued',
  'duplicate_ignored',
  'run_claimed',
  'file_inspected',
  'edit_prepared',
  'check_ran',
  'run_finished',
];
const OWNER_LENGTH = 100;
const REPO_NAME_LENGTH = 100;
const STATE_LENGTH = 20;
const TITLE_LENGTH = 256;
const WORKER_ID_LENGTH = 64;
const AGENT_LENGTH = 32;
const ACTOR_LENGTH = 64;
const EVENT_TYPE_LENGTH = 40;

const now = (knex: Knex) => knex.raw('now()');

const timestampColumn = ({
  knex,
  table,
  name,
}: {
  knex: Knex;
  table: Knex.CreateTableBuilder;
  name: string;
}) => table.timestamp(name, { useTz: true }).notNullable().defaultTo(now(knex));

const reference = ({
  table,
  name,
  target,
}: {
  table: Knex.CreateTableBuilder;
  name: string;
  target: string;
}) => table.integer(name).references('id').inTable(target).onDelete('CASCADE');

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.createTable('repos', (table) => {
    table.increments('id');
    table.bigInteger('github_id').notNullable().unique();
    table.string('owner', OWNER_LENGTH).notNullable();
    table.string('name', REPO_NAME_LENGTH).notNullable();
    table
      .string('status', STATE_LENGTH)
      .notNullable()
      .defaultTo('connected')
      .checkIn(REPO_STATUSES);
    timestampColumn({ knex, table, name: 'created_at' });
    timestampColumn({ knex, table, name: 'updated_at' });
  });

  await knex.schema.createTable('tickets', (table) => {
    table.increments('id');
    reference({ table, name: 'repo_id', target: 'repos' }).notNullable();
    table.integer('issue_number').notNullable().checkPositive();
    table.string('title', TITLE_LENGTH).notNullable();
    table.text('body').nullable();
    table.specificType('labels', 'text[]').notNullable().defaultTo(knex.raw("'{}'"));
    table.string('stage', STATE_LENGTH).notNullable().checkIn(TICKET_STAGES);
    timestampColumn({ knex, table, name: 'created_at' });
    timestampColumn({ knex, table, name: 'updated_at' });
    table.unique(['repo_id', 'issue_number']);
  });

  await knex.schema.createTable('runs', (table) => {
    table.increments('id');
    reference({ table, name: 'ticket_id', target: 'tickets' }).notNullable().index();
    table.string('status', STATE_LENGTH).notNullable().checkIn(RUN_STATUSES);
    table.string('worker_id', WORKER_ID_LENGTH).nullable();
    table.string('agent', AGENT_LENGTH).nullable();
    table.timestamp('claimed_at', { useTz: true }).nullable();
    table.timestamp('finished_at', { useTz: true }).nullable();
    timestampColumn({ knex, table, name: 'created_at' });
  });

  // The worker claims the oldest queued run; the index holds only those rows.
  await knex.raw("CREATE INDEX runs_queued_index ON runs (created_at, id) WHERE status = 'queued'");

  await knex.schema.createTable('events', (table) => {
    table.bigIncrements('id');
    reference({ table, name: 'ticket_id', target: 'tickets' }).notNullable();
    reference({ table, name: 'run_id', target: 'runs' }).nullable();
    table.string('actor', ACTOR_LENGTH).notNullable();
    table.string('type', EVENT_TYPE_LENGTH).notNullable().checkIn(EVENT_TYPES);
    table.text('message').notNullable();
    table.boolean('simulated').notNullable();
    table.jsonb('payload').nullable();
    // clock_timestamp() moves during a transaction, where now() would stamp every event
    // in it with one instant and tie the timeline order to id alone.
    table
      .timestamp('created_at', { useTz: true })
      .notNullable()
      .defaultTo(knex.raw('clock_timestamp()'));
    table.index(['ticket_id', 'created_at', 'id']);
  });
};

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.dropTableIfExists('events');
  await knex.schema.dropTableIfExists('runs');
  await knex.schema.dropTableIfExists('tickets');
  await knex.schema.dropTableIfExists('repos');
};
