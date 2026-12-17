import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { LEASE_MS, readRunRow, startExpiredRun } from '../support/run-lease-fixtures.ts';

type Row = Record<string, unknown>;

describe('sweepExpiredRuns: one transaction', () => {
  const db = useMigratedDatabase();

  const sweep = () =>
    sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: LEASE_MS, actor: 'sweeper-1' });

  it.each([
    { refused: 'run_finished', sessionsUsedUp: true },
    { refused: 'run_requeued', sessionsUsedUp: false },
  ])('rolls every run back when recording $refused fails', async ({ refused, sessionsUsedUp }) => {
    const { runId, ticketId } = await startExpiredRun({ db, sessionsUsedUp });

    try {
      await db.raw(`
      CREATE FUNCTION fail_event_insert() RETURNS trigger AS $$
      BEGIN
        IF NEW.type = TG_ARGV[0] THEN RAISE EXCEPTION '% insert refused', TG_ARGV[0]; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
      await db.raw(
        `CREATE TRIGGER fail_event_insert BEFORE INSERT ON events FOR EACH ROW EXECUTE FUNCTION fail_event_insert('${refused}')`,
      );

      await expect(sweep()).rejects.toThrow(`${refused} insert refused`);
    } finally {
      await db.raw('DROP TRIGGER IF EXISTS fail_event_insert ON events');
      await db.raw('DROP FUNCTION IF EXISTS fail_event_insert()');
    }

    expect(await readRunRow({ db, runId })).toMatchObject({
      status: 'running',
      finished_at: null,
    });
    expect(await db<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      stage: 'in_progress',
    });
    expect(await countEvents({ db, type: 'agent_session_ended' })).toBe(0);
  });
});
