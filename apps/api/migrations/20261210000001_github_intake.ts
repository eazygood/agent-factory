import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const PREVIOUS_REPO_STATUSES = ['connected'];
const REPO_STATUSES = ['connected', 'disconnected'];
const PREVIOUS_TICKET_STAGES = ['queued', 'in_progress', 'done', 'failed'];
const TICKET_STAGES = ['queued', 'in_progress', 'review', 'done', 'failed'];
const PREVIOUS_EVENT_TYPES = [
  'ticket_created',
  'run_queued',
  'duplicate_ignored',
  'run_claimed',
  'file_inspected',
  'edit_prepared',
  'check_ran',
  'run_finished',
];
const PULL_REQUEST_EVENT_TYPES = [
  'pull_request_opened',
  'pull_request_merged',
  'pull_request_closed',
];
const EVENT_TYPES = [...PREVIOUS_EVENT_TYPES, ...PULL_REQUEST_EVENT_TYPES];
const BRANCH_LENGTH = 255;
const DELIVERY_ID_LENGTH = 64;
const DELIVERY_EVENT_LENGTH = 40;
const DELIVERY_ACTION_LENGTH = 40;

const now = (knex: Knex) => knex.raw('now()');

// Postgres cannot bind parameters in DDL, so the values are inlined; they are the
// literals above, never input.
const checkIn = ({ column, values }: { column: string; values: string[] }) =>
  `CHECK (${column} IN (${values.map((value) => `'${value}'`).join(', ')}))`;

// knex's checkIn left these checks unnamed, so Postgres named them <table>_<column>_check.
const replaceCheck = ({
  knex,
  table,
  column,
  values,
}: {
  knex: Knex;
  table: string;
  column: string;
  values: string[];
}) => {
  const constraint = `${table}_${column}_check`;

  return knex.raw(
    `ALTER TABLE ${table} DROP CONSTRAINT ${constraint}, ADD CONSTRAINT ${constraint} ${checkIn({ column, values })}`,
  );
};

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('repos', (table) => {
    table.bigInteger('installation_id').nullable();
    table.string('default_branch', BRANCH_LENGTH).nullable();
    table.specificType('allowed_senders', 'text[]').notNullable().defaultTo(knex.raw("'{}'"));
    table.jsonb('checks').notNullable().defaultTo(knex.raw("'[]'"));
    table.jsonb('mcp_servers').notNullable().defaultTo(knex.raw("'[]'"));
  });
  await replaceCheck({ knex, table: 'repos', column: 'status', values: REPO_STATUSES });

  await replaceCheck({ knex, table: 'tickets', column: 'stage', values: TICKET_STAGES });

  await knex.schema.alterTable('runs', (table) => {
    table.string('branch', BRANCH_LENGTH).nullable();
    table.integer('pull_request_number').nullable();
    table.text('pull_request_url').nullable();
    table.text('workspace_path').nullable();
    table.text('log_path').nullable();
  });
  // A ticket has at most one run in flight, so a redelivered webhook or a racing
  // worker cannot queue a second one.
  await knex.raw(
    "CREATE UNIQUE INDEX runs_one_active_per_ticket ON runs (ticket_id) WHERE status IN ('queued', 'running')",
  );

  await replaceCheck({ knex, table: 'events', column: 'type', values: EVENT_TYPES });

  await knex.schema.createTable('deliveries', (table) => {
    table.increments('id');
    table.string('delivery_id', DELIVERY_ID_LENGTH).notNullable().unique();
    table.string('event', DELIVERY_EVENT_LENGTH).notNullable();
    table.string('action', DELIVERY_ACTION_LENGTH).nullable();
    table.timestamp('received_at', { useTz: true }).notNullable().defaultTo(now(knex));
  });
};

// Restoring a narrower check fails while a row holds a value it lacks, and every integration
// suite starts by rolling back, so the rows are moved to the nearest old value first.
export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.dropTableIfExists('deliveries');

  await knex('events').whereIn('type', PULL_REQUEST_EVENT_TYPES).delete();
  await replaceCheck({ knex, table: 'events', column: 'type', values: PREVIOUS_EVENT_TYPES });

  await knex.raw('DROP INDEX runs_one_active_per_ticket');
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumns(
      'branch',
      'pull_request_number',
      'pull_request_url',
      'workspace_path',
      'log_path',
    );
  });

  await knex('tickets').where({ stage: 'review' }).update({ stage: 'in_progress' });
  await replaceCheck({ knex, table: 'tickets', column: 'stage', values: PREVIOUS_TICKET_STAGES });

  await knex('repos').where({ status: 'disconnected' }).update({ status: 'connected' });
  await replaceCheck({ knex, table: 'repos', column: 'status', values: PREVIOUS_REPO_STATUSES });
  await knex.schema.alterTable('repos', (table) => {
    table.dropColumns(
      'installation_id',
      'default_branch',
      'allowed_senders',
      'checks',
      'mcp_servers',
    );
  });
};
