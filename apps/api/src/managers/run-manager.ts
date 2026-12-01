import type { Knex } from 'knex';

import type { Run } from '../entities/run.ts';
import * as runRepository from '../repositories/run-repository.ts';

// The one way other managers reach runs, so the table has a single owner even
// while every call only passes through.
export const createOne = ({ db, ticketId }: { db: Knex; ticketId: number }): Promise<Run> =>
  runRepository.createOne({ db, ticketId });

export const claimNextQueued = ({
  db,
  workerId,
  agent,
}: {
  db: Knex;
  workerId: string;
  agent: string;
}): Promise<Run | null> => runRepository.claimNextQueued({ db, workerId, agent });

export const updateOne = ({
  db,
  runId,
  status,
}: {
  db: Knex;
  runId: number;
  status: 'succeeded' | 'failed';
}): Promise<Run> => runRepository.updateOne({ db, runId, status });

export const findLatestByTicketIds = ({
  db,
  ticketIds,
}: {
  db: Knex;
  ticketIds: number[];
}): Promise<Run[]> => runRepository.findLatestByTicketIds({ db, ticketIds });
