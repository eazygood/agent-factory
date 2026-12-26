import { describe, expect, it } from 'vitest';

import { SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { stopTicketRun } from '../../src/managers/ticket-stop-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRows, seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';

const finishedEvents = ({ db }: { db: ReturnType<typeof useMigratedDatabase> }) =>
  db(DbTables.Events).where({ type: 'run_finished' });

describe('stopTicketRun', () => {
  const db = useMigratedDatabase();

  it('fails a queued run and its ticket, so no worker claims it', async () => {
    const { ticketId } = await seedRetryableTicket({ db, stage: 'queued', runStatus: 'queued' });

    expect(await stopTicketRun({ db, ticketId })).toMatchObject({ stopped: true });

    const [run] = await readRunRows({ db });

    expect(run).toMatchObject({ status: 'failed' });
    expect(run?.finished_at).not.toBeNull();
    expect(await db(DbTables.Tickets).where({ id: ticketId }).first('stage')).toEqual({
      stage: 'failed',
    });
    expect(await finishedEvents({ db })).toEqual([
      expect.objectContaining({ message: 'Stopped from the dashboard', actor: 'dashboard' }),
    ]);
  });

  it('ends a running run once when two stops race', async () => {
    const { ticketId } = await seedRetryableTicket({
      db,
      stage: 'in_progress',
      runStatus: 'running',
      sessionsStarted: 1,
    });

    const results = await Promise.all([
      stopTicketRun({ db, ticketId }),
      stopTicketRun({ db, ticketId }),
    ]);

    expect(results.filter((result) => result.stopped)).toHaveLength(1);
    expect(await finishedEvents({ db })).toHaveLength(1);
    expect(await db(DbTables.Events).where({ type: 'agent_session_ended' })).toHaveLength(1);
  });

  it('refuses a run that finished first and leaves its result', async () => {
    const { ticketId } = await seedRetryableTicket({ db, stage: 'review', runStatus: 'succeeded' });

    expect(await stopTicketRun({ db, ticketId })).toEqual({
      stopped: false,
      refusal: 'not_stoppable',
    });
    expect((await readRunRows({ db }))[0]).toMatchObject({ status: 'succeeded' });
    expect(await finishedEvents({ db })).toEqual([]);
  });

  it('refuses a simulated run', async () => {
    const { ticketId } = await seedRetryableTicket({
      db,
      stage: 'queued',
      runStatus: 'queued',
      agent: SIMULATED_AGENT_NAME,
    });

    expect(await stopTicketRun({ db, ticketId })).toMatchObject({ stopped: false });
    expect((await readRunRows({ db }))[0]).toMatchObject({ status: 'queued' });
  });
});
