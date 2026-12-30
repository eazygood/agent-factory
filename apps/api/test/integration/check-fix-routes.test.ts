import {
  ApiErrorBodySchema,
  BoardSchema,
  FixChecksResponseSchema,
  TicketTimelineSchema,
} from '@agent-factory/contracts';
import type { TicketStage } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { requestCheckFix } from '../../src/managers/check-fix-manager.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { API_TOKEN_ENV } from '../support/api-token.ts';
import { countAllTables } from '../support/db-reads.ts';
import { seedFinishedRuns } from '../support/github-trigger-fixtures.ts';
import { CONFIG_REPO } from '../support/repo-config-fixtures.ts';
import {
  readLastEvent,
  readRunRows,
  readTicketStage,
  seedRetryableTicket,
} from '../support/ticket-retry-fixtures.ts';
import { DASHBOARD_HEADERS, TOKEN_HEADERS } from '../support/ticket-retry-request.ts';

const UNKNOWN_TICKET_ID = 99_999;

describe('POST /api/tickets/:ticketId/fix-checks', () => {
  const { app } = useApiApp({ env: API_TOKEN_ENV });
  const db = () => app().db;

  const seedFailing = async ({
    stage = 'review',
    hasFailedChecks = true,
    agent,
  }: { stage?: TicketStage; hasFailedChecks?: boolean; agent?: string } = {}) => {
    const seeded = await seedRetryableTicket({
      db: db(),
      stage,
      runStatus: 'succeeded',
      ...(agent && { agent }),
    });

    await db()(DbTables.Tickets)
      .where({ id: seeded.ticketId })
      .update({ has_failed_checks: hasFailedChecks });

    return seeded;
  };
  const fixChecks = ({
    ticketId,
    headers = DASHBOARD_HEADERS,
  }: {
    ticketId: number;
    headers?: Record<string, string>;
  }) => app().inject({ method: 'POST', url: `/api/tickets/${ticketId}/fix-checks`, headers });
  const messageOf = (body: unknown) => ApiErrorBodySchema.parse(body).error.message;

  it('queues one check fix run and moves the ticket to queued', async () => {
    const { ticketId } = await seedFailing();

    const response = await fixChecks({ ticketId });
    const [, queued] = await readRunRows({ db: db() });

    expect(response.statusCode).toBe(202);
    expect(FixChecksResponseSchema.parse(response.json())).toEqual({ runId: queued?.id });
    expect(queued).toMatchObject({ status: 'queued', fixes_checks: true, review_id: null });
    expect(await readTicketStage({ db: db(), ticketId })).toBe('queued');
    expect(await readLastEvent({ db: db() })).toMatchObject({
      type: 'run_queued',
      actor: 'dashboard',
      message: 'Check fix requested from the dashboard',
      simulated: false,
    });
  });

  it('records a request from Telegram as such', async () => {
    const { ticketId } = await seedFailing();

    await requestCheckFix({ db: db(), ticketId, source: 'telegram' });

    expect(await readLastEvent({ db: db() })).toMatchObject({
      actor: 'telegram',
      message: 'Check fix requested from Telegram',
    });
  });

  it('two presses queue one run', async () => {
    const { ticketId } = await seedFailing();

    const responses = await Promise.all([fixChecks({ ticketId }), fixChecks({ ticketId })]);
    const refused = responses.find((response) => response.statusCode === 409);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([202, 409]);
    expect(messageOf(refused?.json())).toBe('A run is already active');
    expect(await readRunRows({ db: db() })).toHaveLength(2);
  });

  it.each([
    ['a ticket without failed checks', { hasFailedChecks: false }],
    ['a ticket not in review', { stage: 'failed' as const }],
    ['a latest run that is not headless', { agent: SIMULATED_AGENT_NAME }],
  ])('answers 409 and writes nothing for %s', async (_name, seed) => {
    const { ticketId } = await seedFailing(seed);
    const before = await countAllTables({ db: db() });

    const response = await fixChecks({ ticketId });

    expect(response.statusCode).toBe(409);
    expect(messageOf(response.json())).toBe('There are no failed checks to fix');
    expect(await countAllTables({ db: db() })).toEqual(before);
  });

  it('refuses a disconnected repo', async () => {
    const { ticketId, repoId } = await seedFailing();

    await db()(DbTables.Repos).where({ id: repoId }).update({ status: 'disconnected' });
    const response = await fixChecks({ ticketId });

    expect(response.statusCode).toBe(409);
    expect(messageOf(response.json())).toBe('The repo is not connected');
  });

  it('answers 429 at the daily run limit', async () => {
    const { ticketId } = await seedFailing();

    await seedFinishedRuns({
      db: db(),
      count: MAX_RUNS_PER_REPO_PER_DAY,
      repoGithubId: CONFIG_REPO.githubId,
    });
    const response = await fixChecks({ ticketId });

    expect(response.statusCode).toBe(429);
    expect(messageOf(response.json())).toBe('The repo reached its daily run limit');
  });

  it('answers 404 for an unknown ticket', async () => {
    expect((await fixChecks({ ticketId: UNKNOWN_TICKET_ID })).statusCode).toBe(404);
  });

  it.each([
    ['neither a token nor an Origin', {}, 401],
    ['an Origin of another site', { ...TOKEN_HEADERS, origin: 'https://evil.example' }, 403],
  ])('writes nothing for %s', async (_name, headers, statusCode) => {
    const { ticketId } = await seedFailing();
    const before = await countAllTables({ db: db() });

    expect((await fixChecks({ ticketId, headers })).statusCode).toBe(statusCode);
    expect(await countAllTables({ db: db() })).toEqual(before);
  });

  it('the card says checksFixable', async () => {
    const { ticketId } = await seedFailing();
    const read = async () => {
      const board = BoardSchema.parse((await app().inject({ url: '/api/tickets' })).json());
      const timeline = TicketTimelineSchema.parse(
        (await app().inject({ url: `/api/tickets/${ticketId}` })).json(),
      );

      return [board.tickets[0]?.checksFixable, timeline.ticket.checksFixable];
    };

    expect(await read()).toEqual([true, true]);
    await fixChecks({ ticketId });
    expect(await read()).toEqual([false, false]);
  });
});
