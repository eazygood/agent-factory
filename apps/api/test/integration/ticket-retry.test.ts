import { MAX_AGENT_SESSIONS } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { TicketNotFoundError } from '../../src/errors/errors.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents, countRows } from '../support/db-reads.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  readLastEvent,
  readRunRows,
  readTicketStage,
  seedRetryableTicket,
} from '../support/ticket-retry-fixtures.ts';
import { retryTwiceAfterBothReadTheTicket } from '../support/ticket-retry-race.ts';

const UNKNOWN_TICKET_ID = 99_999;

describe('retryFailedTicket', () => {
  const db = useMigratedDatabase();

  it('queues a headless run with a fresh session budget for a failed ticket', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    const result = await retryFailedTicket({ db, ticketId, source: 'dashboard' });
    const runs = await readRunRows({ db });

    expect(result).toEqual({ queued: true, runId: runs[1]?.id });
    expect(runs).toEqual([
      expect.objectContaining({ status: 'failed', sessions_started: MAX_AGENT_SESSIONS }),
      expect.objectContaining({
        ticket_id: ticketId,
        status: 'queued',
        agent: 'claude-headless',
        sessions_started: 0,
      }),
    ]);
  });

  it('moves the ticket to queued and records who queued the run', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    const result = await retryFailedTicket({ db, ticketId, source: 'dashboard' });

    expect(await readTicketStage({ db, ticketId })).toBe('queued');
    expect(await readLastEvent({ db })).toMatchObject({
      ticket_id: ticketId,
      run_id: result.queued ? result.runId : null,
      type: 'run_queued',
      actor: 'dashboard',
      simulated: false,
      message: 'Run queued again from the dashboard',
      payload: null,
    });
  });

  it('rejects an unknown ticket with the not-found error and writes nothing', async () => {
    await expect(
      retryFailedTicket({ db, ticketId: UNKNOWN_TICKET_ID, source: 'dashboard' }),
    ).rejects.toThrow(TicketNotFoundError);
    expect(await countRows({ db, table: DbTables.Runs })).toBe(0);
  });

  it('two retries at once queue one run', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    const results = await retryTwiceAfterBothReadTheTicket({ db, ticketId });

    expect(results.filter((result) => result.queued)).toHaveLength(1);
    expect(results).toContainEqual({ queued: false, refusal: 'run_active' });
    expect(await readRunRows({ db })).toHaveLength(2);
    expect(await countEvents({ db, type: 'run_queued' })).toBe(2);
  });

  it('two retries fired together queue one run, whichever refusal the other gets', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    const results = await Promise.all([
      retryFailedTicket({ db, ticketId, source: 'dashboard' }),
      retryFailedTicket({ db, ticketId, source: 'dashboard' }),
    ]);
    const refusals = results.flatMap((result) => (result.queued ? [] : [result.refusal]));

    expect(results.filter((result) => result.queued)).toHaveLength(1);
    expect(['run_active', 'not_failed']).toContain(refusals[0]);
    expect(await readRunRows({ db })).toHaveLength(2);
  });
});
