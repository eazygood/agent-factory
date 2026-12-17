import type { Knex } from 'knex';

// Literals, not imported constants: a migration is a frozen record of the
// schema at one point in time and must not change when the code does.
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
];
const REPAIR_LOOP_EVENT_TYPES = [
  'agent_session_started',
  'agent_session_ended',
  'run_requeued',
  'pull_request_updated',
  'pull_request_reopened',
];
const EVENT_TYPES = [...PREVIOUS_EVENT_TYPES, ...REPAIR_LOOP_EVENT_TYPES];
const EVENT_TYPE_CHECK = 'events_type_check';

// Postgres cannot bind parameters in DDL, so the values are inlined; they are the
// literals above, never input.
const replaceEventTypeCheck = ({ knex, values }: { knex: Knex; values: string[] }) =>
  knex.raw(
    `ALTER TABLE events DROP CONSTRAINT ${EVENT_TYPE_CHECK}, ADD CONSTRAINT ${EVENT_TYPE_CHECK} CHECK (type IN (${values.map((value) => `'${value}'`).join(', ')}))`,
  );

export const up = async (knex: Knex): Promise<void> => {
  await replaceEventTypeCheck({ knex, values: EVENT_TYPES });
};

// Events are history, so stepping down refuses rather than delete them: the narrower check would
// fail on any row with a type it lacks. The count and the check change share the migration's
// transaction.
export const down = async (knex: Knex): Promise<void> => {
  const row = await knex('events')
    .whereIn('type', REPAIR_LOOP_EVENT_TYPES)
    .count({ total: '*' })
    .first<{ total: string }>();
  const count = Number(row?.total ?? 0);

  if (count > 0) {
    throw new Error(
      `Refusing to roll back ${EVENT_TYPE_CHECK}: ${count} events use a repair-loop type and are kept`,
    );
  }

  await replaceEventTypeCheck({ knex, values: PREVIOUS_EVENT_TYPES });
};
