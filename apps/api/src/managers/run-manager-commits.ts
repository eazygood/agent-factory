import type { Knex } from 'knex';

import type { Run } from '../entities/run.ts';
import * as runPushedCommitsRepository from '../repositories/run-pushed-commits-repository.ts';

// Fenced like the other lease writes: null means this worker no longer owns a running run. The
// commit is recorded before it is pushed, so a push whose answer never came back is still known.
export const appendPushedCommit = ({
  db,
  runId,
  workerId,
  commit,
}: {
  db: Knex;
  runId: number;
  workerId: string;
  commit: string;
}): Promise<Run | null> =>
  runPushedCommitsRepository.appendPushedCommit({ db, runId, workerId, commit });

export const findPushedCommitsForTicket = ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<string[]> => runPushedCommitsRepository.findPushedCommitsForTicket({ db, ticketId });

export const findPushedCommitsForReviews = ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<string[]> => runPushedCommitsRepository.findPushedCommitsForReviews({ db, ticketId });

export const findPushedCommitsForReview = ({
  db,
  ticketId,
  reviewId,
}: {
  db: Knex;
  ticketId: number;
  reviewId: number;
}): Promise<string[]> =>
  runPushedCommitsRepository.findPushedCommitsForReview({ db, ticketId, reviewId });
