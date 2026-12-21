import type { Run } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import type { Lease } from './run-fenced-update.ts';
import { reverseTransform } from './run-row.ts';
import type { RunRow } from './run-row.ts';

// The cap is part of the fence, so two writers can never count a session past it. Null means
// the lease is lost or the run has used every session.
export const incrementSessionsFenced = async ({
  db,
  runId,
  workerId,
  maxSessions,
}: Lease & { maxSessions: number }): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId, status: 'running', worker_id: workerId })
    .andWhere('sessions_started', '<', maxSessions)
    .update({ sessions_started: db.raw('sessions_started + 1') })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

// Gives back a slot counted for a session the budget refused, so the count stays the number of
// sessions that ran. Null means the lease is lost or there is nothing to give back.
export const releaseSessionFenced = async ({ db, runId, workerId }: Lease): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId, status: 'running', worker_id: workerId })
    .andWhere('sessions_started', '>', 0)
    .update({ sessions_started: db.raw('sessions_started - 1') })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};
