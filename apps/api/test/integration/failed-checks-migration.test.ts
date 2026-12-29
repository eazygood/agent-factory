import { EventTypeSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const FAILED_CHECKS_MIGRATION = '20261229000001_failed_checks.ts';
const CHECK_VIOLATION = '23514';
const CHECK_EVENT_TYPES = ['pull_request_checks_failed', 'pull_request_checks_passed'];
const REVIEW = { review_id: 1, reviewed_commit: 'a'.repeat(40) };

describe('failed checks migration', () => {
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
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });

    return ticketId;
  };

  const updateRun = async (columns: Record<string, unknown>) =>
    db(DbTables.Runs).update({
      review_id: null,
      reviewed_commit: null,
      resolves_conflicts: false,
      fixes_checks: false,
      check_findings: null,
      ...columns,
    });

  it('starts every ticket and run without failed checks', async () => {
    await intakeTicketId();

    expect(await db(DbTables.Tickets).pluck('has_failed_checks')).toEqual([false]);
    expect(await db(DbTables.Runs).select('fixes_checks', 'check_findings')).toEqual([
      { fixes_checks: false, check_findings: null },
    ]);
  });

  it('accepts the check events and every type the contracts know, and no other', async () => {
    const ticketId = await intakeTicketId();

    for (const type of [...EventTypeSchema.options, ...CHECK_EVENT_TYPES]) {
      await expect(insertEvent({ ticketId, type })).resolves.toBeDefined();
    }
    await expect(insertEvent({ ticketId, type: 'pull_request_checks_lost' })).rejects.toMatchObject(
      { code: CHECK_VIOLATION },
    );
  });

  it('accepts each kind of round alone', async () => {
    await intakeTicketId();

    await expect(updateRun({})).resolves.toBe(1);
    await expect(updateRun(REVIEW)).resolves.toBe(1);
    await expect(updateRun({ resolves_conflicts: true })).resolves.toBe(1);
    await expect(updateRun({ fixes_checks: true })).resolves.toBe(1);
  });

  it.each([
    { name: 'a review and a check fix', columns: { ...REVIEW, fixes_checks: true } },
    {
      name: 'a conflict run and a check fix',
      columns: { resolves_conflicts: true, fixes_checks: true },
    },
    { name: 'a review and a conflict run', columns: { ...REVIEW, resolves_conflicts: true } },
  ])('refuses a run that is both $name', async ({ columns }) => {
    await intakeTicketId();

    await expect(updateRun(columns)).rejects.toMatchObject({ code: CHECK_VIOLATION });
  });

  it('keeps findings only on a run that fixes checks', async () => {
    await intakeTicketId();

    await expect(updateRun({ fixes_checks: true, check_findings: 'A flaky test' })).resolves.toBe(
      1,
    );
    await expect(updateRun({ check_findings: 'A flaky test' })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('steps down to the earlier checks, and up again', async () => {
    const ticketId = await intakeTicketId();

    try {
      await db.migrate.down({ name: FAILED_CHECKS_MIGRATION });

      expect(await db.schema.hasColumn(DbTables.Tickets, 'has_failed_checks')).toBe(false);
      expect(await db.schema.hasColumn(DbTables.Runs, 'fixes_checks')).toBe(false);
      expect(await db.schema.hasColumn(DbTables.Runs, 'check_findings')).toBe(false);
      await expect(
        insertEvent({ ticketId, type: 'pull_request_checks_failed' }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
      await expect(insertEvent({ ticketId, type: 'ticket_reopened' })).resolves.toBeDefined();
      await expect(
        db(DbTables.Runs).update({ ...REVIEW, resolves_conflicts: true }),
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    } finally {
      await db.migrate.latest();
    }

    await expect(updateRun({ fixes_checks: true })).resolves.toBe(1);
  });

  it('refuses to step down while a check event exists, naming how many', async () => {
    const ticketId = await intakeTicketId();

    for (const type of CHECK_EVENT_TYPES) {
      await insertEvent({ ticketId, type });
    }

    await expect(db.migrate.down({ name: FAILED_CHECKS_MIGRATION })).rejects.toThrow(
      /\b2 events\b/,
    );
    expect(await db(DbTables.Events).whereIn('type', CHECK_EVENT_TYPES)).toHaveLength(2);
  });
});
