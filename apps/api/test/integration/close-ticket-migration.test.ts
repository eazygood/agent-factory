import { EventTypeSchema, TicketStageSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const CLOSE_TICKET_MIGRATION = '20261227000001_close_ticket.ts';
const CHECK_VIOLATION = '23514';
const NOT_NULL_VIOLATION = '23502';
const CLOSE_EVENT_TYPES = ['ticket_closed', 'ticket_reopened'];

describe('close ticket migration', () => {
  const db = useMigratedDatabase();

  const insertEvent = async ({ ticketId, type }: { ticketId: number; type: string }) =>
    db(DbTables.Events).insert({
      ticket_id: ticketId,
      actor: 'worker',
      type,
      message: 'm',
      simulated: false,
    });

  const setStage = async ({ ticketId, stage }: { ticketId: number; stage: string }) =>
    db(DbTables.Tickets).where({ id: ticketId }).update({ stage });

  const intakeTicketId = async (): Promise<number> => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });

    return ticketId;
  };

  const hasColumn = () => db.schema.hasColumn(DbTables.Tickets, 'issue_closed');

  it('accepts the closed stage, the close events and every value the contracts know', async () => {
    const ticketId = await intakeTicketId();

    for (const stage of [...TicketStageSchema.options, 'closed']) {
      await expect(setStage({ ticketId, stage })).resolves.toBe(1);
    }
    for (const type of [...EventTypeSchema.options, ...CLOSE_EVENT_TYPES]) {
      await expect(insertEvent({ ticketId, type })).resolves.toBeDefined();
    }
  });

  it('still refuses a stage and an event type nobody declared', async () => {
    const ticketId = await intakeTicketId();

    await expect(setStage({ ticketId, stage: 'archived' })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await expect(insertEvent({ ticketId, type: 'ticket_archived' })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('starts every ticket with its issue open, and refuses a null flag', async () => {
    const ticketId = await intakeTicketId();

    expect(await db(DbTables.Tickets).pluck('issue_closed')).toEqual([false]);
    await expect(
      db(DbTables.Tickets).where({ id: ticketId }).update({ issue_closed: null }),
    ).rejects.toMatchObject({ code: NOT_NULL_VIOLATION });
  });

  it('steps down when nothing was closed, bringing the narrow checks back, and up again', async () => {
    const ticketId = await intakeTicketId();

    try {
      await db.migrate.down({ name: CLOSE_TICKET_MIGRATION });

      expect(await hasColumn()).toBe(false);
      await expect(setStage({ ticketId, stage: 'closed' })).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });
      await expect(insertEvent({ ticketId, type: 'ticket_closed' })).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });
      await expect(setStage({ ticketId, stage: 'failed' })).resolves.toBe(1);
      await expect(insertEvent({ ticketId, type: 'host_decided' })).resolves.toBeDefined();
    } finally {
      await db.migrate.latest();
    }

    expect(await hasColumn()).toBe(true);
    await expect(setStage({ ticketId, stage: 'closed' })).resolves.toBe(1);
  });

  it('refuses to step down while a ticket is closed, and keeps it', async () => {
    const ticketId = await intakeTicketId();

    await setStage({ ticketId, stage: 'closed' });

    try {
      await expect(db.migrate.down({ name: CLOSE_TICKET_MIGRATION })).rejects.toThrow(
        /\b1 tickets are closed and 0 events\b/,
      );

      expect(await hasColumn()).toBe(true);
      expect(await db(DbTables.Tickets).pluck('stage')).toEqual(['closed']);
    } finally {
      await db.migrate.latest();
    }
  });

  it('refuses to step down while a close event exists, naming how many', async () => {
    const ticketId = await intakeTicketId();

    for (const type of CLOSE_EVENT_TYPES) {
      await insertEvent({ ticketId, type });
    }

    try {
      await expect(db.migrate.down({ name: CLOSE_TICKET_MIGRATION })).rejects.toThrow(
        /\b0 tickets are closed and 2 events\b/,
      );

      expect(await db(DbTables.Events).whereIn('type', CLOSE_EVENT_TYPES)).toHaveLength(2);
    } finally {
      await db.migrate.latest();
    }
  });
});
