import { describe, expect, it } from 'vitest';

import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  readLastEvent,
  readTicketStage,
  seedRetryableTicket,
} from '../support/ticket-retry-fixtures.ts';

describe('retryFailedTicket source', () => {
  const db = useMigratedDatabase();

  it('a telegram retry records actor telegram and its message', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    const result = await retryFailedTicket({ db, ticketId, source: 'telegram' });

    expect(result).toMatchObject({ queued: true });
    expect(await readTicketStage({ db, ticketId })).toBe('queued');
    expect(await readLastEvent({ db })).toMatchObject({
      ticket_id: ticketId,
      run_id: result.queued ? result.runId : null,
      type: 'run_queued',
      actor: 'telegram',
      simulated: false,
      message: 'Run queued again from Telegram',
      payload: null,
    });
  });

  it('a dashboard retry is unchanged', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    const result = await retryFailedTicket({ db, ticketId, source: 'dashboard' });

    expect(result).toMatchObject({ queued: true });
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
});
