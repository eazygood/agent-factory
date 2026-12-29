import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
const ROUND_KIND_CHECK = 'runs_one_round_kind';
const FINDINGS_CHECK = 'runs_check_findings_owner';
const PREVIOUS_ROUND_KIND = 'NOT resolves_conflicts OR review_id IS NULL';
const ROUND_KIND =
  '(review_id IS NOT NULL)::int + resolves_conflicts::int + fixes_checks::int <= 1';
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
  'ticket_closed',
  'ticket_reopened',
];
const CHECK_EVENT_TYPES = ['pull_request_checks_failed', 'pull_request_checks_passed'];
const EVENT_TYPES = [...PREVIOUS_EVENT_TYPES, ...CHECK_EVENT_TYPES];

// Postgres cannot bind parameters in DDL, so the values are inlined; they are the
// literals above, never input.
const replaceEventTypes = ({ knex, types }: { knex: Knex; types: string[] }) =>
  knex.raw(
    `ALTER TABLE events DROP CONSTRAINT events_type_check, ADD CONSTRAINT events_type_check CHECK (type IN (${types.map((type) => `'${type}'`).join(', ')}))`,
  );

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('tickets', (table) => {
    table.boolean('has_failed_checks').notNullable().defaultTo(false);
  });
  await knex.schema.alterTable('runs', (table) => {
    table.boolean('fixes_checks').notNullable().defaultTo(false);
    table.text('check_findings').nullable();
  });
  await knex.raw(
    `ALTER TABLE runs
       DROP CONSTRAINT ${ROUND_KIND_CHECK},
       ADD CONSTRAINT ${ROUND_KIND_CHECK} CHECK (${ROUND_KIND}),
       ADD CONSTRAINT ${FINDINGS_CHECK} CHECK (fixes_checks OR check_findings IS NULL)`,
  );
  await replaceEventTypes({ knex, types: EVENT_TYPES });
};

// Events are append-only, so stepping down refuses rather than delete history.
export const down = async (knex: Knex): Promise<void> => {
  const row = await knex('events')
    .whereIn('type', CHECK_EVENT_TYPES)
    .count({ total: '*' })
    .first<{ total: string }>();
  const events = Number(row?.total ?? 0);

  if (events > 0) {
    throw new Error(
      `Refusing to roll back failed checks: ${events} events use a check type, and they are kept`,
    );
  }

  await replaceEventTypes({ knex, types: PREVIOUS_EVENT_TYPES });
  // Dropping a column drops the checks that name it.
  await knex.schema.alterTable('runs', (table) => {
    table.dropColumn('check_findings');
    table.dropColumn('fixes_checks');
  });
  await knex.raw(
    `ALTER TABLE runs ADD CONSTRAINT ${ROUND_KIND_CHECK} CHECK (${PREVIOUS_ROUND_KIND})`,
  );
  await knex.schema.alterTable('tickets', (table) => {
    table.dropColumn('has_failed_checks');
  });
};
