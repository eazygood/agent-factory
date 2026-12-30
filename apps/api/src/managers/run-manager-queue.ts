import type { Knex } from 'knex';

import type { Run, RunReview } from '../entities/run.ts';
import * as runRepository from '../repositories/run-repository.ts';

// Null means the ticket already has a queued or running run.
export const createOneIfNoneActive = ({
  db,
  ticketId,
  agent,
  review,
  resolvesConflicts,
  fixesChecks,
}: {
  db: Knex;
  ticketId: number;
  agent: string;
  review?: RunReview | null | undefined;
  resolvesConflicts?: boolean | undefined;
  fixesChecks?: boolean | undefined;
}): Promise<Run | null> =>
  runRepository.createOneIfNoneActive({
    db,
    ticketId,
    agent,
    review,
    resolvesConflicts,
    fixesChecks,
  });
