import type { Knex } from 'knex';

import type { Run } from '../entities/run.ts';
import * as runRepository from '../repositories/run-repository.ts';

// The one way other managers reach runs, so the table has a single owner even
// while every call only passes through.
export const createOne = ({
  db,
  ticketId,
  agent,
}: {
  db: Knex;
  ticketId: number;
  agent?: string | undefined;
}): Promise<Run> => runRepository.createOne({ db, ticketId, agent });

export const claimNextQueued = ({
  db,
  workerId,
  agent,
}: {
  db: Knex;
  workerId: string;
  agent: string;
}): Promise<Run | null> => runRepository.claimNextQueued({ db, workerId, agent });

export const claimQueuedForAgent = ({
  db,
  ticketId,
  agent,
  sessionId,
}: {
  db: Knex;
  ticketId: number;
  agent: string;
  sessionId: string;
}): Promise<Run | null> => runRepository.claimQueuedForAgent({ db, ticketId, agent, sessionId });

export const findOneForUpdate = ({ db, runId }: { db: Knex; runId: number }): Promise<Run | null> =>
  runRepository.findOneForUpdate({ db, runId });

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

export const createOneIfNoneActive = ({
  db,
  ticketId,
  agent,
}: {
  db: Knex;
  ticketId: number;
  agent: string;
}): Promise<Run | null> => runRepository.createOneIfNoneActive({ db, ticketId, agent });

export const countCreatedInLastDayForRepo = ({
  db,
  repoId,
}: {
  db: Knex;
  repoId: number;
}): Promise<number> => runRepository.countCreatedInLastDayForRepo({ db, repoId });
