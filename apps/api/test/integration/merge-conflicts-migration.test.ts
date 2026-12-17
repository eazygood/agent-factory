import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const MERGE_CONFLICTS_MIGRATION = '20261217000001_merge_conflicts.ts';
const CHECK_VIOLATION = '23514';
const MERGE_CONFLICT_EVENT_TYPES = ['pull_request_conflicted', 'pull_request_conflicts_cleared'];

describe('merge conflicts migration', () => {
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

  const hasColumn = () => db.schema.hasColumn(DbTables.Tickets, 'has_merge_conflicts');

  it('starts every ticket without merge conflicts', async () => {
    await intakeTicketId();

    const ticket = await db(DbTables.Tickets).first<{ has_merge_conflicts: boolean }>(
      'has_merge_conflicts',
    );

    expect(ticket.has_merge_conflicts).toBe(false);
  });

  it('refuses a null flag, so a ticket is always either with or without conflicts', async () => {
    const ticketId = await intakeTicketId();

    await expect(
      db(DbTables.Tickets).where({ id: ticketId }).update({ has_merge_conflicts: null }),
    ).rejects.toMatchObject({ code: '23502' });
  });

  it('steps down with no conflict events, dropping the column and the types, and up again', async () => {
    const ticketId = await intakeTicketId();

    try {
      await db.migrate.down({ name: MERGE_CONFLICTS_MIGRATION });

      expect(await hasColumn()).toBe(false);
      await expect(
        insertEvent({ ticketId, type: 'pull_request_conflicted' }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
      await expect(insertEvent({ ticketId, type: 'pull_request_updated' })).resolves.toBeDefined();
    } finally {
      await db.migrate.latest();
    }

    expect(await hasColumn()).toBe(true);
    for (const type of MERGE_CONFLICT_EVENT_TYPES) {
      await expect(insertEvent({ ticketId, type })).resolves.toBeDefined();
    }
  });

  it('refuses to step down while a conflict event exists, naming how many', async () => {
    const ticketId = await intakeTicketId();
    const [kept, alsoKept] = MERGE_CONFLICT_EVENT_TYPES;

    await insertEvent({ ticketId, type: kept! });
    await insertEvent({ ticketId, type: alsoKept! });

    try {
      await expect(db.migrate.down({ name: MERGE_CONFLICTS_MIGRATION })).rejects.toThrow(
        /\b2 events\b/,
      );

      expect(await hasColumn()).toBe(true);
      expect(await db(DbTables.Events).whereIn('type', MERGE_CONFLICT_EVENT_TYPES)).toHaveLength(2);
    } finally {
      await db.migrate.latest();
    }
  });
});
