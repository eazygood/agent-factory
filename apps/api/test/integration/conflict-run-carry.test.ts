import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import * as timelineManager from '../../src/managers/timeline-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { connectTriggerRepo, labelIssue, readRows } from '../support/github-trigger-fixtures.ts';
import { WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';
import { seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';

const COMMIT = 'c'.repeat(40);
const WORKER = 'headless-a1f3';

describe('a conflict run', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;

  const seedFailedConflictRun = async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    await db()(DbTables.Runs).where({ ticket_id: ticketId }).update({ resolves_conflicts: true });

    return { ticketId };
  };

  const retriedRun = async ({ ticketId }: { ticketId: number }) => {
    const result = await retryFailedTicket({ db: db(), ticketId, source: 'dashboard' });

    return runManager.findOne({ db: db(), runId: result.queued ? result.runId : 0 });
  };

  it('a run stores resolvesConflicts', async () => {
    const { ticketId } = await seedRetryableTicket({ db: db() });

    const created = await runManager.createOneIfNoneActive({
      db: db(),
      ticketId,
      agent: HEADLESS_AGENT_NAME,
      resolvesConflicts: true,
    });
    const read = await runManager.findOne({ db: db(), runId: created!.id });

    expect(created?.resolvesConflicts).toBe(true);
    expect(read?.resolvesConflicts).toBe(true);
  });

  it('a run cannot be both a review and a conflict run', async () => {
    const { ticketId } = await seedFailedConflictRun();

    await expect(
      db()(DbTables.Runs)
        .where({ ticket_id: ticketId })
        .update({ review_id: 900, reviewed_commit: COMMIT }),
    ).rejects.toThrow('runs_one_round_kind');
  });

  it('Try again repeats a conflict run', async () => {
    const { ticketId } = await seedFailedConflictRun();

    expect(await retriedRun({ ticketId })).toMatchObject({
      resolvesConflicts: true,
      review: null,
    });
  });

  it('Try again after the pull request closed queues a fresh run', async () => {
    const { ticketId } = await seedFailedConflictRun();

    await timelineManager.recordEvent({
      db: db(),
      event: {
        ticketId,
        runId: null,
        type: 'pull_request_closed',
        actor: 'github',
        message: 'Pull request closed',
        simulated: false,
        payload: null,
      },
    });

    expect(await retriedRun({ ticketId })).toMatchObject({ resolvesConflicts: false });
  });

  it('relabelling repeats a conflict run', async () => {
    await connectTriggerRepo({ app: app() });
    await labelIssue({ app: app() });
    await db()(DbTables.Tickets).update({ stage: 'failed' });
    await db()(DbTables.Runs).update({ status: 'failed', resolves_conflicts: true });

    await labelIssue({ app: app(), deliveryId: 'conflict-relabel-1' });
    const [, queued] = await readRows({ db: db(), table: DbTables.Runs });

    expect(queued).toMatchObject({ status: 'queued', resolves_conflicts: true });
  });

  it('commits pushed by a conflict run count as round commits', async () => {
    const { ticketId } = await seedFailedConflictRun();

    await db()(DbTables.Runs)
      .where({ ticket_id: ticketId })
      .update({ status: 'running', worker_id: WORKER });
    const [run] = await runManager.findManyByTicketId({ db: db(), ticketId });

    await runManager.appendPushedCommit({
      db: db(),
      runId: run!.id,
      workerId: WORKER,
      commit: COMMIT,
    });

    expect(await runManager.findPushedCommitsForRounds({ db: db(), ticketId })).toEqual([COMMIT]);
    expect(
      await runManager.findPushedCommitsForRounds({ db: db(), ticketId: ticketId + 1 }),
    ).toEqual([]);
  });
});
