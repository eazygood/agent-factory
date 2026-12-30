import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import { CHECK_FIX_EVENT_BY_SOURCE } from '../entities/check-fix.ts';
import type { CheckFixRefusal, CheckFixResult } from '../entities/check-fix.ts';
import type { RetrySource } from '../entities/ticket-retry.ts';
import { TicketNotFoundError } from '../errors/errors.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from './github/trigger-manager.ts';
import * as repoManager from './repo-manager.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';
import * as timelineManager from './timeline-manager.ts';

export type { CheckFixRefusal, CheckFixResult };

// The one place the rule lives, for the board and the request. Only the headless agent's run
// has a branch and pull request to push a fix to.
export const isChecksFixable = ({
  stage,
  hasFailedChecks,
  latestRunAgent,
}: {
  stage: TicketStage;
  hasFailedChecks: boolean;
  latestRunAgent: string | null;
}): boolean => stage === 'review' && hasFailedChecks && latestRunAgent === HEADLESS_AGENT_NAME;

const refuse = ({ refusal }: { refusal: CheckFixRefusal }): CheckFixResult => ({
  queued: false,
  refusal,
});

const requestInTransaction = async ({
  db,
  ticketId,
  source,
}: {
  db: Knex;
  ticketId: number;
  source: RetrySource;
}): Promise<CheckFixResult> => {
  const ticket = await ticketManager.findOne({ db, ticketId });

  if (!ticket) {
    throw new TicketNotFoundError({ ticketId });
  }

  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  // Asked first: a second press finds the ticket queued, and the run is the better answer.
  if (latestRun?.status === 'queued' || latestRun?.status === 'running') {
    return refuse({ refusal: 'run_active' });
  }

  const fixable = isChecksFixable({
    stage: ticket.stage,
    hasFailedChecks: ticket.hasFailedChecks,
    latestRunAgent: latestRun?.agent ?? null,
  });

  if (!fixable) {
    return refuse({ refusal: 'no_failed_checks' });
  }

  const repo = await repoManager.findOne({ db, repoId: ticket.repoId });

  if (repo?.status !== 'connected') {
    return refuse({ refusal: 'repo_disconnected' });
  }

  const runsToday = await runManager.countCreatedInLastDayForRepo({ db, repoId: repo.id });

  // A soft cap, as for Try again.
  if (runsToday >= MAX_RUNS_PER_REPO_PER_DAY) {
    return refuse({ refusal: 'daily_limit' });
  }

  // The unique index on active runs has the last word, so two presses at once queue one run.
  const run = await runManager.createOneIfNoneActive({
    db,
    ticketId,
    agent: HEADLESS_AGENT_NAME,
    fixesChecks: true,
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
      ...CHECK_FIX_EVENT_BY_SOURCE[source],
      simulated: false,
      payload: null,
    },
    stage: 'queued',
  });

  return { queued: true, runId: run.id };
};

export const requestCheckFix = ({
  db,
  ticketId,
  source,
}: {
  db: Knex;
  ticketId: number;
  source: RetrySource;
}): Promise<CheckFixResult> =>
  withTransaction({
    db,
    callback: (trx) => requestInTransaction({ db: trx, ticketId, source }),
  });
