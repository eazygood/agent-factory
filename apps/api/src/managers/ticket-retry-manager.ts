import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import { RETRY_EVENT_BY_SOURCE } from '../entities/ticket-retry.ts';
import type { RetryRefusal, RetryResult, RetrySource } from '../entities/ticket-retry.ts';
import { TicketNotFoundError } from '../errors/errors.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from './github/trigger-manager.ts';
import { findCarriedReview } from './carried-review.ts';
import * as repoManager from './repo-manager.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';
import * as timelineManager from './timeline-manager.ts';

export type { RetryRefusal, RetryResult, RetrySource };

// The one place the rule lives: only the headless agent's failures can be retried, because only
// its run reuses the ticket's branch and pull request.
export const isTicketRetryable = ({
  stage,
  latestRunAgent,
}: {
  stage: TicketStage;
  latestRunAgent: string | null;
}): boolean => stage === 'failed' && latestRunAgent === HEADLESS_AGENT_NAME;

const refuse = ({ refusal }: { refusal: RetryRefusal }): RetryResult => ({
  queued: false,
  refusal,
});

const retryInTransaction = async ({
  db,
  ticketId,
  source,
}: {
  db: Knex;
  ticketId: number;
  source: RetrySource;
}): Promise<RetryResult> => {
  // Locked, so a close arriving with this retry waits, and then finds the ticket queued.
  const ticket = await ticketManager.findOne({ db, ticketId, forUpdate: true });

  if (!ticket) {
    throw new TicketNotFoundError({ ticketId });
  }

  // isTicketRetryable, the one predicate the board uses too, checks the stage as well; this guard
  // only exists to give a ticket that is not failed its own refusal.
  if (ticket.stage !== 'failed') {
    return refuse({ refusal: 'not_failed' });
  }

  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });
  const retryable = isTicketRetryable({
    stage: ticket.stage,
    latestRunAgent: latestRun?.agent ?? null,
  });

  if (!retryable) {
    return refuse({ refusal: 'not_retryable' });
  }

  const repo = await repoManager.findOne({ db, repoId: ticket.repoId });

  if (repo?.status !== 'connected') {
    return refuse({ refusal: 'repo_disconnected' });
  }

  const runsToday = await runManager.countCreatedInLastDayForRepo({ db, repoId: repo.id });

  // A soft cap: two retries on different tickets can both pass it and overshoot by one.
  if (runsToday >= MAX_RUNS_PER_REPO_PER_DAY) {
    return refuse({ refusal: 'daily_limit' });
  }

  // The unique index on active runs has the last word, so two retries at once queue one run.
  const run = await runManager.createOneIfNoneActive({
    db,
    ticketId,
    agent: HEADLESS_AGENT_NAME,
    review: await findCarriedReview({ db, ticketId }),
  });

  if (!run) {
    return refuse({ refusal: 'run_active' });
  }

  await timelineManager.recordEvent({
    db,
    event: {
      ticketId,
      runId: run.id,
      type: 'run_queued',
      ...RETRY_EVENT_BY_SOURCE[source],
      simulated: false,
      payload: null,
    },
    stage: 'queued',
  });

  return { queued: true, runId: run.id };
};

// A new run starts with a fresh session budget; the run that claims it reuses the ticket's
// branch and pull request.
export const retryFailedTicket = ({
  db,
  ticketId,
  source,
}: {
  db: Knex;
  ticketId: number;
  source: RetrySource;
}): Promise<RetryResult> =>
  withTransaction({
    db,
    callback: (trx) => retryInTransaction({ db: trx, ticketId, source }),
  });
