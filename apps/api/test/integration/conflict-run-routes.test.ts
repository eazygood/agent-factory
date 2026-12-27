import {
  ApiErrorBodySchema,
  BoardSchema,
  ResolveConflictsResponseSchema,
  TicketTimelineSchema,
} from '@agent-factory/contracts';
import type { TicketStage } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { requestConflictResolution } from '../../src/managers/conflict-run-manager.ts';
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

describe('POST /api/tickets/:ticketId/resolve-conflicts', () => {
  const { app } = useApiApp({ env: API_TOKEN_ENV });
  const db = () => app().db;

  const seedConflicted = async ({
    stage = 'review',
    hasMergeConflicts = true,
    agent,
  }: { stage?: TicketStage; hasMergeConflicts?: boolean; agent?: string } = {}) => {
    const seeded = await seedRetryableTicket({
      db: db(),
      stage,
      runStatus: 'succeeded',
      ...(agent && { agent }),
    });

    await db()(DbTables.Tickets)
      .where({ id: seeded.ticketId })
      .update({ has_merge_conflicts: hasMergeConflicts });

    return seeded;
  };
  const resolve = ({
    ticketId,
    headers = DASHBOARD_HEADERS,
  }: {
    ticketId: number;
    headers?: Record<string, string>;
  }) =>
    app().inject({ method: 'POST', url: `/api/tickets/${ticketId}/resolve-conflicts`, headers });
  const messageOf = (body: unknown) => ApiErrorBodySchema.parse(body).error.message;

  it('queues one conflict run and moves the ticket to queued', async () => {
    const { ticketId } = await seedConflicted();

    const response = await resolve({ ticketId });
    const [, queued] = await readRunRows({ db: db() });

    expect(response.statusCode).toBe(202);
    expect(ResolveConflictsResponseSchema.parse(response.json())).toEqual({ runId: queued?.id });
    expect(queued).toMatchObject({ status: 'queued', resolves_conflicts: true, review_id: null });
    expect(await readTicketStage({ db: db(), ticketId })).toBe('queued');
    expect(await readLastEvent({ db: db() })).toMatchObject({
      type: 'run_queued',
      actor: 'dashboard',
      message: 'Conflict resolution requested from the dashboard',
      simulated: false,
    });
  });

  it('records a request from Telegram as such', async () => {
    const { ticketId } = await seedConflicted();

    await requestConflictResolution({ db: db(), ticketId, source: 'telegram' });

    expect(await readLastEvent({ db: db() })).toMatchObject({
      actor: 'telegram',
      message: 'Conflict resolution requested from Telegram',
    });
  });

  it('two presses queue one run', async () => {
    const { ticketId } = await seedConflicted();

    const responses = await Promise.all([resolve({ ticketId }), resolve({ ticketId })]);
    const refused = responses.find((response) => response.statusCode === 409);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([202, 409]);
    expect(messageOf(refused?.json())).toBe('A run is already active');
    expect(await readRunRows({ db: db() })).toHaveLength(2);
  });

  it.each([
    ['a ticket without the conflict flag', { hasMergeConflicts: false }],
    ['a ticket not in review', { stage: 'failed' as const }],
    ['a latest run that is not headless', { agent: SIMULATED_AGENT_NAME }],
  ])('answers 409 and writes nothing for %s', async (_name, seed) => {
    const { ticketId } = await seedConflicted(seed);
    const before = await countAllTables({ db: db() });

    const response = await resolve({ ticketId });

    expect(response.statusCode).toBe(409);
    expect(messageOf(response.json())).toBe('There is no conflict to resolve');
    expect(await countAllTables({ db: db() })).toEqual(before);
  });

  it('refuses a disconnected repo', async () => {
    const { ticketId, repoId } = await seedConflicted();

    await db()(DbTables.Repos).where({ id: repoId }).update({ status: 'disconnected' });
    const response = await resolve({ ticketId });

    expect(response.statusCode).toBe(409);
    expect(messageOf(response.json())).toBe('The repo is not connected');
  });

  it('answers 429 at the daily run limit', async () => {
    const { ticketId } = await seedConflicted();

    await seedFinishedRuns({
      db: db(),
      count: MAX_RUNS_PER_REPO_PER_DAY,
      repoGithubId: CONFIG_REPO.githubId,
    });
    const response = await resolve({ ticketId });

    expect(response.statusCode).toBe(429);
    expect(messageOf(response.json())).toBe('The repo reached its daily run limit');
  });

  it('answers 404 for an unknown ticket', async () => {
    expect((await resolve({ ticketId: UNKNOWN_TICKET_ID })).statusCode).toBe(404);
  });

  it.each([
    ['neither a token nor an Origin', {}, 401],
    ['an Origin of another site', { ...TOKEN_HEADERS, origin: 'https://evil.example' }, 403],
  ])('writes nothing for %s', async (_name, headers, statusCode) => {
    const { ticketId } = await seedConflicted();
    const before = await countAllTables({ db: db() });

    expect((await resolve({ ticketId, headers })).statusCode).toBe(statusCode);
    expect(await countAllTables({ db: db() })).toEqual(before);
  });

  it('the card says conflictsResolvable', async () => {
    const { ticketId } = await seedConflicted();
    const read = async () => {
      const board = BoardSchema.parse((await app().inject({ url: '/api/tickets' })).json());
      const timeline = TicketTimelineSchema.parse(
        (await app().inject({ url: `/api/tickets/${ticketId}` })).json(),
      );

      return [board.tickets[0]?.conflictsResolvable, timeline.ticket.conflictsResolvable];
    };

    expect(await read()).toEqual([true, true]);
    await resolve({ ticketId });
    expect(await read()).toEqual([false, false]);
  });
});
