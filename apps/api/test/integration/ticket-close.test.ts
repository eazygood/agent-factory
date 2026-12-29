import { ApiErrorBodySchema, CloseTicketResponseSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { updateOneIssueClosed } from '../../src/managers/ticket-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { API_TOKEN_ENV } from '../support/api-token.ts';
import { DASHBOARD_HEADERS, TOKEN_HEADERS } from '../support/ticket-retry-request.ts';
import { seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';

const UNKNOWN_TICKET_ID = 99_999;

describe('POST /api/tickets/:ticketId/close', () => {
  const { app } = useApiApp({ env: API_TOKEN_ENV });
  const db = () => app().db;
  const close = ({
    ticketId,
    payload = { reason: 'not_needed' },
    headers = DASHBOARD_HEADERS,
  }: {
    ticketId: number;
    payload?: unknown;
    headers?: Record<string, string>;
  }) =>
    app().inject({
      method: 'POST',
      url: `/api/tickets/${ticketId}/close`,
      headers,
      payload: payload as object,
    });
  const readTicket = (ticketId: number) =>
    db()(DbTables.Tickets)
      .where({ id: ticketId })
      .first<{ stage: string; issue_closed: boolean } | undefined>();

  it('closes a failed ticket with a fixed, not simulated, timeline event', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    const response = await close({ ticketId, payload: { reason: 'duplicate' } });

    expect(response.statusCode).toBe(202);
    expect(CloseTicketResponseSchema.parse(response.json())).toEqual({ ticketId });
    expect(await readTicket(ticketId)).toMatchObject({ stage: 'closed', issue_closed: false });
    expect(
      await db()(DbTables.Events).where({ ticket_id: ticketId, type: 'ticket_closed' }),
    ).toEqual([
      expect.objectContaining({
        actor: 'dashboard',
        simulated: false,
        message: 'Closed from the dashboard: duplicate of another issue',
        payload: { source: 'dashboard', reason: 'duplicate' },
      }),
    ]);
  });

  it.each([
    ['a missing reason', {}],
    ['an unknown reason', { reason: 'because' }],
  ])('answers 400 for %s and changes nothing', async (_name, payload) => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    expect((await close({ ticketId, payload })).statusCode).toBe(400);
    expect(await readTicket(ticketId)).toMatchObject({ stage: 'failed' });
  });

  it('refuses a ticket that is not failed with 409', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db(), stage: 'in_progress' });

    const response = await close({ ticketId });

    expect(response.statusCode).toBe(409);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await readTicket(ticketId)).toMatchObject({ stage: 'in_progress' });
  });

  it('answers 404 for an unknown ticket', async () => {
    expect((await close({ ticketId: UNKNOWN_TICKET_ID })).statusCode).toBe(404);
  });

  it('refuses a cross-origin request without the token, accepts the token', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    const refused = await close({ ticketId, headers: { origin: 'https://evil.example' } });

    expect(refused.statusCode).toBe(403);
    expect(await readTicket(ticketId)).toMatchObject({ stage: 'failed' });
    expect((await close({ ticketId, headers: TOKEN_HEADERS })).statusCode).toBe(202);
  });

  it('stays closed when the issue is reopened, but follows a close made by the issue', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    await close({ ticketId });

    await updateOneIssueClosed({ db: db(), ticketId: ticketId, issueClosed: false });

    expect(await readTicket(ticketId)).toMatchObject({ stage: 'closed' });

    const moved = await db()(DbTables.Tickets).where({ id: ticketId }).update({ stage: 'failed' });

    expect(moved).toBe(1);
    await updateOneIssueClosed({ db: db(), ticketId, issueClosed: true });
    await updateOneIssueClosed({ db: db(), ticketId, issueClosed: false });

    expect(await readTicket(ticketId)).toMatchObject({ stage: 'failed', issue_closed: false });
  });

  it('lets exactly one of Close and Try again win', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    const [closed, retried] = await Promise.all([
      close({ ticketId }),
      retryFailedTicket({ db: db(), ticketId, source: 'dashboard' }),
    ]);
    const ticket = await readTicket(ticketId);
    const stage = ticket?.stage;

    expect(retried.queued).toBe(closed.statusCode !== 202);
    expect(stage).toBe(retried.queued ? 'queued' : 'closed');
  });
});
