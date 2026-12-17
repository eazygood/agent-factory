import { EventTypeSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const EVENT_TYPES_MIGRATION = '20261216000002_event_types.ts';
const CHECK_VIOLATION = '23514';
// Frozen with the migration: the types the check allowed before it.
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

describe('event types migration', () => {
  const db = useMigratedDatabase();

  const insertEvent = async ({ ticketId, type }: { ticketId: number; type: string }) =>
    db(DbTables.Events).insert({
      ticket_id: ticketId,
      actor: 'worker',
      type,
      message: 'm',
      simulated: false,
    });

  const intakeTicketId = async (): Promise<number> => {
    await intakeIssue({ db, intake: sampleIntake() });

    const ticket = await db(DbTables.Tickets).first<{ id: number }>('id');

    return ticket.id;
  };

  it('accepts every event type the contracts know', async () => {
    const ticketId = await intakeTicketId();

    for (const type of EventTypeSchema.options) {
      await expect(insertEvent({ ticketId, type })).resolves.toBeDefined();
    }
  });

  it('still refuses a type nobody declared', async () => {
    const ticketId = await intakeTicketId();

    await expect(insertEvent({ ticketId, type: 'agent_session_paused' })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('steps down past rows that use the new types and brings the check back', async () => {
    const ticketId = await intakeTicketId();

    for (const type of REPAIR_LOOP_EVENT_TYPES) {
      await insertEvent({ ticketId, type });
    }

    try {
      await db.migrate.down({ name: EVENT_TYPES_MIGRATION });

      expect(await db(DbTables.Events).whereIn('type', REPAIR_LOOP_EVENT_TYPES)).toEqual([]);
      await expect(insertEvent({ ticketId, type: 'agent_session_started' })).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });

      for (const type of PREVIOUS_EVENT_TYPES) {
        await expect(insertEvent({ ticketId, type })).resolves.toBeDefined();
      }
    } finally {
      await db.migrate.latest();
    }

    await expect(insertEvent({ ticketId, type: 'agent_session_started' })).resolves.toBeDefined();
  });
});
