import { BoardSchema, TicketTimelineSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { useApiApp } from '../support/api-app.ts';
import { claimSimulatedRun } from '../support/external-run-fixtures.ts';
import {
  PULL_REQUEST_URL,
  seedHeadlessRun,
  useWorkspaceSandbox,
} from '../support/run-log-route-fixtures.ts';

const WORKSPACE_PATH = '/var/factory/workspaces/run-1';
const LOG_PATH = `${WORKSPACE_PATH}/run.log`;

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
});
