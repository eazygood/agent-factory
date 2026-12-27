import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { stopTicketRun } from '../../src/managers/ticket-stop-manager.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { timelineManager } from '../../src/managers/index.ts';
import { useApiApp } from '../support/api-app.ts';
import {
  TRIGGER_ISSUE_NUMBER,
  TRIGGER_REPO,
  connectTriggerRepo,
  labelIssue,
  readRows,
} from '../support/github-trigger-fixtures.ts';
import { TEST_OWNER, WEBHOOK_ENV, deliver } from '../support/github-webhook-fixtures.ts';

const issueEvent = ({ action, stateReason }: { action: string; stateReason?: string }) => ({
  action,
  repository: { id: TRIGGER_REPO.id, name: TRIGGER_REPO.name, owner: { login: TEST_OWNER } },
  issue: { number: TRIGGER_ISSUE_NUMBER, state_reason: stateReason },
});

describe('github issues closed and reopened', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const send = ({
    action,
    stateReason,
    deliveryId,
  }: {
    action: string;
    stateReason?: string;
    deliveryId?: string;
  }) =>
    deliver({
      app: app(),
      event: 'issues',
      payload: issueEvent({ action, stateReason }),
      deliveryId,
    });
  const ticket = async () => (await readRows({ db: db(), table: DbTables.Tickets }))[0]!;
  const eventTypes = async () =>
    (await readRows({ db: db(), table: DbTables.Events })).map(({ type }) => type);
  const seed = async ({ stage }: { stage: string }) => {
    await connectTriggerRepo({ app: app() });
    await labelIssue({ app: app() });
    await db()(DbTables.Tickets).update({ stage });
    await db()(DbTables.Runs).update({ status: stage === 'failed' ? 'failed' : 'running' });
    return (await ticket()).id as number;
  };

  it('closes a failed ticket with the reason as fixed text, once per delivery', async () => {
    await seed({ stage: 'failed' });

    await send({ action: 'closed', stateReason: 'not_planned', deliveryId: 'close-1' });
    await send({ action: 'closed', stateReason: 'not_planned', deliveryId: 'close-1' });

    expect(await ticket()).toMatchObject({ stage: 'closed', issue_closed: true });
    expect((await eventTypes()).filter((type) => type === 'ticket_closed')).toHaveLength(1);
  });

  it.each(['queued', 'in_progress', 'review', 'done'])(
    'remembers a close without moving a %s ticket',
    async (stage) => {
      await seed({ stage });
      await send({ action: 'closed' });

      expect(await ticket()).toMatchObject({ stage, issue_closed: true });
      expect(await eventTypes()).not.toContain('ticket_closed');
    },
  );

  it('returns a closed ticket to failed on reopen and starts no run', async () => {
    await seed({ stage: 'failed' });
    await send({ action: 'closed' });
    const runsBefore = await readRows({ db: db(), table: DbTables.Runs });

    await send({ action: 'reopened' });

    expect(await ticket()).toMatchObject({ stage: 'failed', issue_closed: false });
    expect(await readRows({ db: db(), table: DbTables.Runs })).toHaveLength(runsBefore.length);
    expect(await eventTypes()).toContain('ticket_reopened');
  });

  it('ends a failing run in closed when the close came first, failed when reopened first', async () => {
    const ticketId = await seed({ stage: 'in_progress' });
    const fail = () =>
      timelineManager.recordEvent({
        db: db(),
        event: {
          ticketId,
          runId: null,
          type: 'run_finished',
          actor: 'worker',
          message: 'Run failed',
          simulated: false,
          payload: null,
        },
        stage: 'failed',
        onlyFromStage: 'in_progress',
      });

    await send({ action: 'closed' });
    await fail();
    expect(await ticket()).toMatchObject({ stage: 'closed' });
    expect(await eventTypes()).toContain('ticket_closed');

    await db()(DbTables.Tickets).update({ stage: 'in_progress' });
    await send({ action: 'reopened' });
    await fail();
    expect(await ticket()).toMatchObject({ stage: 'failed' });
  });

  it('refuses Try again on a closed ticket and queues it on a new label', async () => {
    const ticketId = await seed({ stage: 'failed' });

    await send({ action: 'closed' });

    expect(await retryFailedTicket({ db: db(), ticketId, source: 'dashboard' })).toEqual({
      queued: false,
      refusal: 'not_failed',
    });
    expect(await stopTicketRun({ db: db(), ticketId })).toMatchObject({ stopped: false });

    await labelIssue({ app: app(), deliveryId: 'relabel-1' });
    expect(await ticket()).toMatchObject({ stage: 'queued' });
  });
});
