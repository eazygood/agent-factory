import { describe, expect, it } from 'vitest';

import { useApiApp } from '../support/api-app.ts';
import { NO_API_TOKEN_ENV } from '../support/api-token.ts';
import { readRunRows, seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';
import { DASHBOARD_HEADERS, postRetry } from '../support/ticket-retry-request.ts';

// Without FACTORY_API_TOKEN no bearer value can authorize; only the dashboard's own origin does.
describe('POST /api/tickets/:ticketId/retry without FACTORY_API_TOKEN', () => {
  const { app } = useApiApp({ env: NO_API_TOKEN_ENV });
  const retry = ({ ticketId, headers }: { ticketId: number; headers?: Record<string, string> }) =>
    postRetry({ app: app(), ticketId, headers });

  it('still answers 202 to a request from the dashboard', async () => {
    const { ticketId } = await seedRetryableTicket({ db: app().db });

    const response = await retry({ ticketId, headers: DASHBOARD_HEADERS });

    expect(response.statusCode).toBe(202);
    expect(await readRunRows({ db: app().db })).toHaveLength(2);
  });

  it.each([
    ['no authorization header', {}],
    ['the literal word null as the token', { authorization: 'Bearer null' }],
    ['an empty token', { authorization: 'Bearer ' }],
    ['the bare scheme', { authorization: 'Bearer' }],
  ])('answers 401 and queues nothing with %s', async (_name, headers) => {
    const { ticketId } = await seedRetryableTicket({ db: app().db });

    const response = await retry({ ticketId, headers });

    expect(response.statusCode).toBe(401);
    expect(await readRunRows({ db: app().db })).toHaveLength(1);
  });
});
