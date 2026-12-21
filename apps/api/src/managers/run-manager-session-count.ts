import type { Knex } from 'knex';

import type { Run } from '../entities/run.ts';
import * as runSessionCountRepository from '../repositories/run-session-count-repository.ts';

type Lease = { db: Knex; runId: number; workerId: string };

export const incrementSessionsFenced = ({
  db,
  runId,
  workerId,
  maxSessions,
}: Lease & { maxSessions: number }): Promise<Run | null> =>
  runSessionCountRepository.incrementSessionsFenced({ db, runId, workerId, maxSessions });

export const releaseSessionFenced = ({ db, runId, workerId }: Lease): Promise<Run | null> =>
  runSessionCountRepository.releaseSessionFenced({ db, runId, workerId });
