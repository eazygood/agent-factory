import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { Run } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import { reverseTransform } from './run-row.ts';
import type { RunRow } from './run-row.ts';

export type Lease = { db: DbExecutor; runId: number; workerId: string };

// The fence: every write is conditional on the run still being running and owned by this worker.
// A matched row returns the run, no row returns null, and null means the lease is lost. A
// database error is not a lost lease, so it is never caught here.
export const updateOwned = async ({
  db,
  runId,
  workerId,
  changes,
  timeoutMs,
}: Lease & {
  changes: Record<string, unknown>;
  timeoutMs?: number | undefined;
}): Promise<Run | null> => {
  const update = db(DbTables.Runs)
    .where({ id: runId, status: 'running', worker_id: workerId })
    .update(changes)
    .returning<RunRow[]>('*');
  const [row] = await (timeoutMs === undefined
    ? update
    : update.timeout(timeoutMs, { cancel: true }));

  return row ? reverseTransform({ row }) : null;
};
