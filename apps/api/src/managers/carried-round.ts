import type { EventType } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { RunReview } from '../entities/run.ts';
import * as eventManager from './event-manager.ts';
import * as runManager from './run-manager.ts';

const PULL_REQUEST_STATE_EVENTS: readonly EventType[] = [
  'pull_request_opened',
  'pull_request_updated',
  'pull_request_reopened',
  'pull_request_closed',
  'pull_request_merged',
];

// The round a new run of a failed ticket takes from the latest run (a review, conflict or check
// fix round), on Try again and on a relabel. A round works on an open pull request: closed or merged since that run was queued, the
// run starts fresh. A reopen writes no event, so an older close says nothing about a newer run.
export const findCarriedRound = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<{
  review: RunReview | null;
  resolvesConflicts: boolean;
  fixesChecks: boolean;
}> => {
  const events = await eventManager.findMany({ db, ticketId });
  const newest = events.findLast(({ type }) => PULL_REQUEST_STATE_EVENTS.includes(type));
  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });
  const ended = newest?.type === 'pull_request_closed' || newest?.type === 'pull_request_merged';

  if (!latestRun || (ended && newest.createdAt > latestRun.createdAt)) {
    return { review: null, resolvesConflicts: false, fixesChecks: false };
  }

  return {
    review: latestRun.review,
    resolvesConflicts: latestRun.resolvesConflicts,
    fixesChecks: latestRun.fixesChecks,
  };
};
