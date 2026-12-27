import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const CLOSED_STAGE = 'closed';
const PREVIOUS_TICKET_STAGES = ['queued', 'in_progress', 'review', 'done', 'failed'];
const TICKET_STAGES = [...PREVIOUS_TICKET_STAGES, CLOSED_STAGE];
const PREVIOUS_EVENT_TYPES = [
  'ticket_created',
  'run_queued',
  'duplicate_ignored',
  'run_claimed',
  'file_inspected',
  'edit_prepared',
  'check_ran',
  'run_finished',
  'pull_request_opened',
  'pull_request_merged',
  'pull_request_closed',
  'agent_session_started',
  'agent_session_ended',
  'run_requeued',
  'pull_request_updated',
  'pull_request_reopened',
  'pull_request_conflicted',
  'pull_request_conflicts_cleared',
  'host_refused',
  'host_decided',
];
const CLOSE_EVENT_TYPES = ['ticket_closed', 'ticket_reopened'];
const EVENT_TYPES = [...PREVIOUS_EVENT_TYPES, ...CLOSE_EVENT_TYPES];

// Postgres cannot bind parameters in DDL, so the values are inlined; they are the
// literals above, never input.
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
    `ALTER TABLE ${table} DROP CONSTRAINT ${constraint}, ADD CONSTRAINT ${constraint} CHECK (${column} IN (${values.map((value) => `'${value}'`).join(', ')}))`,
  );
};

const countIn = async ({
  knex,
  table,
  column,
  values,
}: {
  knex: Knex;
  table: string;
  column: string;
  values: string[];
}): Promise<number> => {
  const row = await knex(table)
    .whereIn(column, values)
    .count({ total: '*' })
    .first<{ total: string }>();

  return Number(row?.total ?? 0);
};

// Not null with a default, so existing tickets need no backfill: the factory has not recorded
// an issue closing before, and a run still checks its issue on GitHub when it starts.
export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('tickets', (table) => {
    table.boolean('issue_closed').notNullable().defaultTo(false);
  });
  await replaceCheck({ knex, table: 'tickets', column: 'stage', values: TICKET_STAGES });
  await replaceCheck({ knex, table: 'events', column: 'type', values: EVENT_TYPES });
};

// Stepping down refuses rather than reopen a closed ticket or delete history.
export const down = async (knex: Knex): Promise<void> => {
  const tickets = await countIn({
    knex,
    table: 'tickets',
    column: 'stage',
    values: [CLOSED_STAGE],
  });
  const events = await countIn({
    knex,
    table: 'events',
    column: 'type',
    values: CLOSE_EVENT_TYPES,
  });

  if (tickets > 0 || events > 0) {
    throw new Error(
      `Refusing to roll back closed tickets: ${tickets} tickets are closed and ${events} events use a close type, and they are kept`,
    );
  }

  await replaceCheck({ knex, table: 'events', column: 'type', values: PREVIOUS_EVENT_TYPES });
  await replaceCheck({ knex, table: 'tickets', column: 'stage', values: PREVIOUS_TICKET_STAGES });
  await knex.schema.alterTable('tickets', (table) => {
    table.dropColumn('issue_closed');
  });
};
