import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import { CONFLICT_RUN_EVENT_BY_SOURCE } from '../entities/conflict-run.ts';
import type { ConflictRunRefusal, ConflictRunResult } from '../entities/conflict-run.ts';
import type { RetrySource } from '../entities/ticket-retry.ts';
import { TicketNotFoundError } from '../errors/errors.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from './github/trigger-manager.ts';
import * as repoManager from './repo-manager.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';
import * as timelineManager from './timeline-manager.ts';

export type { ConflictRunRefusal, ConflictRunResult };

// The one place the rule lives, for the board and the request. Only the headless agent's run
// has a branch and pull request to merge into.
export const isConflictResolvable = ({
  stage,
  hasMergeConflicts,
  latestRunAgent,
}: {
  stage: TicketStage;
  hasMergeConflicts: boolean;
  latestRunAgent: string | null;
}): boolean => stage === 'review' && hasMergeConflicts && latestRunAgent === HEADLESS_AGENT_NAME;

const refuse = ({ refusal }: { refusal: ConflictRunRefusal }): ConflictRunResult => ({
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
}): Promise<ConflictRunResult> => {
  const ticket = await ticketManager.findOne({ db, ticketId });

  if (!ticket) {
    throw new TicketNotFoundError({ ticketId });
  }

  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  // Asked first: a second press finds the ticket queued, and the run is the better answer.
  if (latestRun?.status === 'queued' || latestRun?.status === 'running') {
    return refuse({ refusal: 'run_active' });
  }

  const resolvable = isConflictResolvable({
    stage: ticket.stage,
    hasMergeConflicts: ticket.hasMergeConflicts,
    latestRunAgent: latestRun?.agent ?? null,
  });

  if (!resolvable) {
    return refuse({ refusal: 'no_conflict' });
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
    resolvesConflicts: true,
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
      ...CONFLICT_RUN_EVENT_BY_SOURCE[source],
      simulated: false,
      payload: null,
    },
    stage: 'queued',
  });

  return { queued: true, runId: run.id };
};

export const requestConflictResolution = ({
  db,
  ticketId,
  source,
}: {
  db: Knex;
  ticketId: number;
  source: RetrySource;
}): Promise<ConflictRunResult> =>
  withTransaction({
    db,
    callback: (trx) => requestInTransaction({ db: trx, ticketId, source }),
  });
