import type { RunStatus, TicketStage } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME, SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countAllTables } from '../support/db-reads.ts';
import { seedFinishedRuns } from '../support/github-trigger-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CONFIG_REPO } from '../support/repo-config-fixtures.ts';
import { readTicketStage, seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';

const RUN_STATUS_OF_STAGE: Record<Exclude<TicketStage, 'failed'>, RunStatus> = {
  queued: 'queued',
  in_progress: 'running',
  review: 'succeeded',
  done: 'succeeded',
  closed: 'failed',
};

describe('retryFailedTicket refusals', () => {
  const db = useMigratedDatabase();
  const seedRuns = ({ count }: { count: number }) =>
    seedFinishedRuns({ db, count, repoGithubId: CONFIG_REPO.githubId });
  // A refusal is a result, not a write: the same call must leave every table as it found it.
  const refusalOf = async ({ ticketId }: { ticketId: number }) => {
    const before = await countAllTables({ db });
    const result = await retryFailedTicket({ db, ticketId, source: 'dashboard' });

    expect(await countAllTables({ db })).toEqual(before);

    return result;
  };
  const refusalNameOf = async ({ ticketId }: { ticketId: number }) => {
    const result = await refusalOf({ ticketId });

    return result.queued ? 'queued' : result.refusal;
  };

  it.each(Object.entries(RUN_STATUS_OF_STAGE) as [TicketStage, RunStatus][])(
    'refuses a %s ticket as not_failed',
    async (stage, runStatus) => {
      const { ticketId } = await seedRetryableTicket({ db, stage, runStatus });

      expect(await refusalOf({ ticketId })).toEqual({ queued: false, refusal: 'not_failed' });
      expect(await readTicketStage({ db, ticketId })).toBe(stage);
    },
  );

  it('refuses a failed ticket whose latest run was not the headless agent as not_retryable', async () => {
    const { ticketId } = await seedRetryableTicket({ db, agent: SIMULATED_AGENT_NAME });

    expect(await refusalOf({ ticketId })).toEqual({ queued: false, refusal: 'not_retryable' });
  });

  it('refuses a ticket of a disconnected repo as repo_disconnected', async () => {
    const { ticketId, repoId } = await seedRetryableTicket({ db });

    await db(DbTables.Repos).where({ id: repoId }).update({ status: 'disconnected' });

    expect(await refusalOf({ ticketId })).toEqual({ queued: false, refusal: 'repo_disconnected' });
  });

  it('refuses at the repo daily run limit as daily_limit', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    // The ticket's own failed run counts too, so one fewer reaches the limit.
    await seedRuns({ count: MAX_RUNS_PER_REPO_PER_DAY - 1 });

    expect(await refusalOf({ ticketId })).toEqual({ queued: false, refusal: 'daily_limit' });
  });

  it('retries one run below the daily limit', async () => {
    const { ticketId } = await seedRetryableTicket({ db });

    await seedRuns({ count: MAX_RUNS_PER_REPO_PER_DAY - 2 });

    expect(await retryFailedTicket({ db, ticketId, source: 'dashboard' })).toMatchObject({
      queued: true,
    });
  });

  it('refuses a failed ticket that already has an active run as run_active', async () => {
    const { ticketId } = await seedRetryableTicket({ db, runStatus: 'queued' });

    expect(await refusalOf({ ticketId })).toEqual({ queued: false, refusal: 'run_active' });
  });

  it('reports the first failing check as the conditions are fixed one by one', async () => {
    const { ticketId, repoId } = await seedRetryableTicket({
      db,
      stage: 'review',
      runStatus: 'queued',
      agent: SIMULATED_AGENT_NAME,
    });
    const ticketRuns = () => db(DbTables.Runs).where({ ticket_id: ticketId });
    const fixes = [
      () => db(DbTables.Tickets).where({ id: ticketId }).update({ stage: 'failed' }),
      () => ticketRuns().update({ agent: HEADLESS_AGENT_NAME }),
      () => db(DbTables.Repos).where({ id: repoId }).update({ status: 'connected' }),
      () => db(DbTables.Runs).whereNot({ ticket_id: ticketId }).delete(),
    ];

    await db(DbTables.Repos).where({ id: repoId }).update({ status: 'disconnected' });
    await seedRuns({ count: MAX_RUNS_PER_REPO_PER_DAY });

    const refusals = [await refusalNameOf({ ticketId })];

    for (const fix of fixes) {
      await fix();
      refusals.push(await refusalNameOf({ ticketId }));
    }

    expect(refusals).toEqual([
      'not_failed',
      'not_retryable',
      'repo_disconnected',
      'daily_limit',
      'run_active',
    ]);
  });
});
