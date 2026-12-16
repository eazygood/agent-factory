import { ApiErrorBodySchema, RetryTicketResponseSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { useApiApp } from '../support/api-app.ts';
import { API_TOKEN_ENV, WRONG_API_TOKEN, bearer } from '../support/api-token.ts';
import { countAllTables } from '../support/db-reads.ts';
import { seedFinishedRuns } from '../support/github-trigger-fixtures.ts';
import { CONFIG_REPO } from '../support/repo-config-fixtures.ts';
import { DASHBOARD_HEADERS, TOKEN_HEADERS, postRetry } from '../support/ticket-retry-request.ts';
import { readRunRows, seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';

const UNKNOWN_TICKET_ID = 99_999;

describe('POST /api/tickets/:ticketId/retry', () => {
  const { app } = useApiApp({ env: API_TOKEN_ENV });
  const db = () => app().db;
  const retry = ({
    ticketId,
    headers,
  }: {
    ticketId: number | string;
    headers?: Record<string, string>;
  }) => postRetry({ app: app(), ticketId, headers });
  const codeOf = (body: unknown) => ApiErrorBodySchema.parse(body).error.code;

  it('answers 202 with the new run id to a request from the dashboard', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    const response = await retry({ ticketId, headers: DASHBOARD_HEADERS });
    const runs = await readRunRows({ db: db() });

    expect(response.statusCode).toBe(202);
    expect(RetryTicketResponseSchema.parse(response.json())).toEqual({ runId: runs[1]?.id });
  });

  it('answers 202 to the API token without an Origin', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    const response = await retry({ ticketId, headers: TOKEN_HEADERS });

    expect(response.statusCode).toBe(202);
    expect(RetryTicketResponseSchema.safeParse(response.json()).success).toBe(true);
    expect(await readRunRows({ db: db() })).toHaveLength(2);
  });

  it('answers 202 to a request from the dashboard that carries a wrong token', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });
    const headers = { ...DASHBOARD_HEADERS, authorization: bearer({ token: WRONG_API_TOKEN }) };

    expect((await retry({ ticketId, headers })).statusCode).toBe(202);
  });

  it('answers 401 and writes nothing with neither a token nor an Origin', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });
    const before = await countAllTables({ db: db() });

    const response = await retry({ ticketId });

    expect(response.statusCode).toBe(401);
    expect(codeOf(response.json())).toBe('unauthorized');
    expect(await countAllTables({ db: db() })).toEqual(before);
  });

  it('answers 401 with a wrong token and no Origin', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });
    const headers = { authorization: bearer({ token: WRONG_API_TOKEN }) };

    expect((await retry({ ticketId, headers })).statusCode).toBe(401);
  });

  it('answers 401 before it validates or looks up the ticket', async () => {
    const malformed = await retry({ ticketId: 'abc' });
    const unknown = await retry({ ticketId: UNKNOWN_TICKET_ID });

    expect([malformed.statusCode, unknown.statusCode]).toEqual([401, 401]);
  });

  it.each([
    ['an Origin of another site', { origin: 'https://evil.example' }],
    ['the literal null Origin of a sandboxed frame', { origin: 'null' }],
    ['a cross-site Fetch Metadata header', { 'sec-fetch-site': 'cross-site' }],
  ])('answers 403 and writes nothing for %s, even with the API token', async (_name, extra) => {
    const { ticketId } = await seedRetryableTicket({ db: db() });
    const before = await countAllTables({ db: db() });

    const response = await retry({ ticketId, headers: { ...TOKEN_HEADERS, ...extra } });

    expect(response.statusCode).toBe(403);
    expect(await countAllTables({ db: db() })).toEqual(before);
  });

  it('answers 409 for a ticket in review', async () => {
    const { ticketId } = await seedRetryableTicket({
      db: db(),
      stage: 'review',
      runStatus: 'succeeded',
    });

    const response = await retry({ ticketId, headers: DASHBOARD_HEADERS });

    expect(response.statusCode).toBe(409);
    expect(codeOf(response.json())).toBe('invalid_request');
    expect(ApiErrorBodySchema.parse(response.json()).error.message).toBe(
      'Only a failed ticket can be retried',
    );
  });

  it('answers 429 at the daily run limit', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    await seedFinishedRuns({
      db: db(),
      count: MAX_RUNS_PER_REPO_PER_DAY,
      repoGithubId: CONFIG_REPO.githubId,
    });
    const response = await retry({ ticketId, headers: DASHBOARD_HEADERS });

    expect(response.statusCode).toBe(429);
    expect(ApiErrorBodySchema.parse(response.json()).error.message).toBe(
      'The repo reached its daily run limit',
    );
  });

  it('answers 400 for a ticket id that is not a number', async () => {
    const response = await retry({ ticketId: 'abc', headers: DASHBOARD_HEADERS });

    expect(response.statusCode).toBe(400);
    expect(codeOf(response.json())).toBe('invalid_request');
  });

  it('answers 404 for an unknown ticket', async () => {
    const response = await retry({ ticketId: UNKNOWN_TICKET_ID, headers: DASHBOARD_HEADERS });

    expect(response.statusCode).toBe(404);
    expect(codeOf(response.json())).toBe('not_found');
  });
});
