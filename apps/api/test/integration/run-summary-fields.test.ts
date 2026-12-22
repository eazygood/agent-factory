import { BoardSchema, MAX_AGENT_SESSIONS, TicketTimelineSchema } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';

import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { useApiApp } from '../support/api-app.ts';
import { claimSimulatedRun } from '../support/external-run-fixtures.ts';
import {
  PULL_REQUEST_URL,
  seedHeadlessRun,
  useWorkspaceSandbox,
} from '../support/run-log-route-fixtures.ts';
import { seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';

const WORKSPACE_PATH = '/var/factory/workspaces/run-1';
const LOG_PATH = `${WORKSPACE_PATH}/run.log`;
const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const LANGFUSE_BASE_URL = 'http://localhost:3100';
const LANGFUSE_PROJECT_ID = 'proj1';
const TRACE_URL = `${LANGFUSE_BASE_URL}/project/${LANGFUSE_PROJECT_ID}/traces/${TRACE_ID}`;
// Empty counts as unset, so a shell that exports Langfuse variables cannot leak into a test.
const LANGFUSE_UNSET = {
  LANGFUSE_BASE_URL: '',
  LANGFUSE_PUBLIC_KEY: '',
  LANGFUSE_SECRET_KEY: '',
  LANGFUSE_PROJECT_ID: '',
};

describe('the run on a card and on the timeline', () => {
  const sandbox = useWorkspaceSandbox();
  const { app } = useApiApp({ env: sandbox.env });
  const db = () => app().db;
  const readCard = async ({ ticketId }: { ticketId: number }) => {
    const board = BoardSchema.parse((await app().inject({ url: '/api/tickets' })).json());

    return board.tickets.find((card) => card.id === ticketId)?.currentRun;
  };
  const readTimelineRun = async ({ ticketId }: { ticketId: number }) =>
    TicketTimelineSchema.parse((await app().inject({ url: `/api/tickets/${ticketId}` })).json())
      .ticket.currentRun;

  it('carry the pull request, the workspace and whether a log exists', async () => {
    const { ticketId } = await seedHeadlessRun({
      db: db(),
      logPath: LOG_PATH,
      workspacePath: WORKSPACE_PATH,
      pullRequestUrl: PULL_REQUEST_URL,
    });
    const expected = {
      simulated: false,
      pullRequestUrl: PULL_REQUEST_URL,
      workspacePath: WORKSPACE_PATH,
      hasLog: true,
    };

    expect(await readCard({ ticketId })).toMatchObject(expected);
    expect(await readTimelineRun({ ticketId })).toMatchObject(expected);
  });

  it('never put the log path itself on the wire', async () => {
    await seedHeadlessRun({ db: db(), logPath: LOG_PATH, workspacePath: WORKSPACE_PATH });

    const body = (await app().inject({ url: '/api/tickets' })).body;

    expect(body).not.toContain(LOG_PATH);
    expect(body).not.toContain('logPath');
  });

  it('say hasLog is false until a log path is stored', async () => {
    const { ticketId } = await seedHeadlessRun({ db: db() });

    expect(await readCard({ ticketId })).toMatchObject({
      pullRequestUrl: null,
      workspacePath: null,
      hasLog: false,
    });
    expect(await readTimelineRun({ ticketId })).toMatchObject({ hasLog: false });
  });

  it('are null, null and false for a simulated run', async () => {
    const { ticketId } = await claimSimulatedRun({ db: db() });
    const expected = { simulated: true, pullRequestUrl: null, workspacePath: null, hasLog: false };

    expect(await readCard({ ticketId })).toEqual(expect.objectContaining(expected));
    expect(await readTimelineRun({ ticketId })).toEqual(expect.objectContaining(expected));
  });

  it('carry the sessions each run started, on the timeline run by run', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    await retryFailedTicket({ db: db(), ticketId, source: 'dashboard' });

    const timeline = TicketTimelineSchema.parse(
      (await app().inject({ url: `/api/tickets/${ticketId}` })).json(),
    );

    expect(timeline.runs.map((run) => run.sessionsStarted)).toEqual([0, MAX_AGENT_SESSIONS]);
    expect(timeline.ticket.currentRun?.sessionsStarted).toBe(0);
    expect(timeline.ticket.retryable).toBe(false);
  });

  it('say on the timeline that a failed headless ticket can be tried again', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    const timeline = TicketTimelineSchema.parse(
      (await app().inject({ url: `/api/tickets/${ticketId}` })).json(),
    );

    expect(timeline.ticket.retryable).toBe(true);
    expect(timeline.runs).toEqual([
      expect.objectContaining({ sessionsStarted: MAX_AGENT_SESSIONS }),
    ]);
  });
});

// What each endpoint says about one ticket's current run, and about every run on its timeline.
const readTraceUrls = async ({ app, ticketId }: { app: FastifyInstance; ticketId: number }) => {
  const board = BoardSchema.parse((await app.inject({ url: '/api/tickets' })).json());
  const timeline = TicketTimelineSchema.parse(
    (await app.inject({ url: `/api/tickets/${ticketId}` })).json(),
  );

  return {
    card: board.tickets.find((card) => card.id === ticketId)?.currentRun?.traceUrl,
    timelineCurrent: timeline.ticket.currentRun?.traceUrl,
    timelineRuns: timeline.runs.map((run) => run.traceUrl),
  };
};

describe('the link to a run trace', () => {
  describe('with no Langfuse configuration', () => {
    const { app } = useApiApp({ env: { ...process.env, ...LANGFUSE_UNSET } });

    it('traceUrl is null without Langfuse configuration', async () => {
      const { ticketId } = await seedHeadlessRun({ db: app().db, traceId: TRACE_ID });

      expect(await readTraceUrls({ app: app(), ticketId })).toEqual({
        card: null,
        timelineCurrent: null,
        timelineRuns: [null],
      });
    });
  });

  describe('with a base URL and a project id', () => {
    const { app } = useApiApp({
      env: {
        ...process.env,
        ...LANGFUSE_UNSET,
        LANGFUSE_BASE_URL,
        LANGFUSE_PROJECT_ID,
      },
    });

    it('traceUrl is null for a run without a trace id', async () => {
      const { ticketId } = await seedHeadlessRun({ db: app().db });

      expect(await readTraceUrls({ app: app(), ticketId })).toEqual({
        card: null,
        timelineCurrent: null,
        timelineRuns: [null],
      });
    });

    it("traceUrl links to the run's trace", async () => {
      const { ticketId } = await seedHeadlessRun({ db: app().db, traceId: TRACE_ID });

      expect(await readTraceUrls({ app: app(), ticketId })).toEqual({
        card: TRACE_URL,
        timelineCurrent: TRACE_URL,
        timelineRuns: [TRACE_URL],
      });
    });
  });

  describe('with a base URL that ends in a slash', () => {
    const { app } = useApiApp({
      env: {
        ...process.env,
        ...LANGFUSE_UNSET,
        LANGFUSE_BASE_URL: `${LANGFUSE_BASE_URL}/`,
        LANGFUSE_PROJECT_ID,
      },
    });

    it("traceUrl links to the run's trace without a double slash", async () => {
      const { ticketId } = await seedHeadlessRun({ db: app().db, traceId: TRACE_ID });

      const urls = await readTraceUrls({ app: app(), ticketId });

      expect(urls.card).toBe(TRACE_URL);
      expect(urls.timelineRuns).toEqual([TRACE_URL]);
      expect(urls.card).not.toContain('//project');
    });
  });
});
