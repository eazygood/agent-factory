import {
  ApiErrorBodySchema,
  BoardSchema,
  MAX_AGENT_SESSIONS,
  RepoListSchema,
} from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSimulatedAgent } from '../../src/adapters/simulated-agent-adapter.ts';
import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';
import { SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun, workNextRun } from '../../src/managers/worker-manager.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { emptyTables, migrateFresh } from '../support/integration-db.ts';
import { seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';

const UNKNOWN_ID = 999;

describe('board routes', () => {
  let app: FastifyInstance;
  const agent = createSimulatedAgent({ stepDelayMs: 0 });
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  beforeAll(async () => {
    app = await buildApp({ config: loadConfig({ env: process.env }), logger: false });
    await migrateFresh({ db: app.db });
  });

  afterAll(() => app.close());

  beforeEach(() => emptyTables({ db: app.db }));

  const getJson = (url: string) => app.inject({ method: 'GET', url });
  const readBoard = async (url = '/api/tickets') =>
    BoardSchema.parse((await getJson(url)).json()).tickets;

  it('lists repos for the filter', async () => {
    await intakeIssue({ db: app.db, intake: sampleIntake() });

    expect(RepoListSchema.parse((await getJson('/api/repos')).json()).repos).toEqual([
      expect.objectContaining({
        githubId: 101,
        owner: 'demo',
        name: 'async-utils',
        status: 'connected',
      }),
    ]);
  });

  it('returns a card per ticket, most recently updated first', async () => {
    const first = await intakeIssue({ db: app.db, intake: sampleIntake({ number: 1 }) });

    const second = await intakeIssue({ db: app.db, intake: sampleIntake({ number: 2 }) });

    await intakeIssue({ db: app.db, intake: sampleIntake({ number: 1 }) });

    const tickets = await readBoard();

    expect(tickets.map((card) => card.id)).toEqual([first.ticketId, second.ticketId]);
    expect(tickets[0]).toMatchObject({
      stage: 'queued',
      repo: { owner: 'demo', name: 'async-utils' },
      currentRun: { status: 'queued', workerId: null, simulated: false },
    });
  });

  it('filters cards by repoId and returns none for an unknown repo', async () => {
    await intakeIssue({ db: app.db, intake: sampleIntake({ githubId: 101, name: 'first' }) });
    await intakeIssue({ db: app.db, intake: sampleIntake({ githubId: 202, name: 'second' }) });
    const { repos } = RepoListSchema.parse((await getJson('/api/repos')).json());
    const second = repos.find((repo) => repo.name === 'second')!;

    const tickets = await readBoard(`/api/tickets?repoId=${second.id}`);

    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({ repo: { id: second.id, name: 'second' } });
    expect(await readBoard(`/api/tickets?repoId=${UNKNOWN_ID}`)).toEqual([]);
  });

  it('shows the claiming worker and the simulated flag from the current run', async () => {
    await intakeIssue({ db: app.db, intake: sampleIntake() });
    await claimNextRun({ db: app.db, workerId: 'worker-a', agent });

    const [card] = await readBoard();

    expect(card).toMatchObject({
      stage: 'in_progress',
      currentRun: { status: 'running', workerId: 'worker-a', simulated: true },
    });
  });

  it('keeps the simulated flag after a duplicate becomes the latest event', async () => {
    const { ticketId } = await intakeIssue({ db: app.db, intake: sampleIntake() });

    await workNextRun({ db: app.db, agent, workerId: 'worker-a', logger });
    await intakeIssue({ db: app.db, intake: sampleIntake() });

    const [card] = await readBoard();

    expect(card).toMatchObject({
      id: ticketId,
      stage: 'done',
      currentRun: { simulated: true },
      latestEvent: { type: 'duplicate_ignored', simulated: false },
    });
  });

  it('marks a failed headless ticket retryable and shows the sessions its run started', async () => {
    await seedRetryableTicket({ db: app.db });

    const [card] = await readBoard();

    expect(card).toMatchObject({
      stage: 'failed',
      retryable: true,
      currentRun: { agent: 'claude-headless', sessionsStarted: MAX_AGENT_SESSIONS },
    });
  });

  it.each([1, MAX_AGENT_SESSIONS - 1])(
    'marks a failed ticket retryable whatever its run has left, here %s sessions started',
    async (sessionsStarted) => {
      await seedRetryableTicket({ db: app.db, sessionsStarted });

      const [card] = await readBoard();

      expect(card).toMatchObject({ retryable: true, currentRun: { sessionsStarted } });
    },
  );

  it('does not mark a failed simulated ticket retryable', async () => {
    await seedRetryableTicket({ db: app.db, agent: SIMULATED_AGENT_NAME });

    const [card] = await readBoard();

    expect(card).toMatchObject({ stage: 'failed', retryable: false });
  });

  it('does not mark a ticket in review retryable', async () => {
    await seedRetryableTicket({ db: app.db, stage: 'review', runStatus: 'succeeded' });

    const [card] = await readBoard();

    expect(card).toMatchObject({ stage: 'review', retryable: false });
  });

  it('does not mark a failed ticket without a run retryable', async () => {
    const { ticketId } = await seedRetryableTicket({ db: app.db });

    await app.db('runs').where({ ticket_id: ticketId }).delete();

    const [card] = await readBoard();

    expect(card).toMatchObject({ stage: 'failed', currentRun: null, retryable: false });
  });

  it('shows a run that has not started a session as zero', async () => {
    await intakeIssue({ db: app.db, intake: sampleIntake() });

    const [card] = await readBoard();

    expect(card?.currentRun?.sessionsStarted).toBe(0);
  });

  it.each([
    ['a non-numeric repoId', '/api/tickets?repoId=abc'],
    ['a repoId beyond the integer column', '/api/tickets?repoId=3000000000'],
    ['a ticket id beyond the integer column', '/api/tickets/3000000000'],
    ['a ticket id in exponent notation beyond the integer column', '/api/tickets/1e10'],
  ])('rejects %s with 400', async (_label, url) => {
    const response = await getJson(url);

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('returns 404 not_found for an unknown ticket and 400 for a non-numeric id', async () => {
    const unknown = await getJson(`/api/tickets/${UNKNOWN_ID}`);
    const malformed = await getJson('/api/tickets/abc');

    expect(unknown.statusCode).toBe(404);
    expect(ApiErrorBodySchema.parse(unknown.json()).error.code).toBe('not_found');
    expect(malformed.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(malformed.json()).error.code).toBe('invalid_request');
  });
});
