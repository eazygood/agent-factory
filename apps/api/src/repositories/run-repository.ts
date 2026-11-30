import { RunStatusSchema } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { Run } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';

type RunRow = {
  id: number;
  ticket_id: number;
  status: string;
  worker_id: string | null;
  agent: string | null;
  claimed_at: Date | null;
  finished_at: Date | null;
  created_at: Date;
};

const reverseTransform = ({ row }: { row: RunRow }): Run => ({
  id: row.id,
  ticketId: row.ticket_id,
  status: RunStatusSchema.parse(row.status),
  workerId: row.worker_id,
  agent: row.agent,
  claimedAt: row.claimed_at,
  finishedAt: row.finished_at,
  createdAt: row.created_at,
});

export const createOne = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<Run> => {
  const [row] = await db(DbTables.Runs)
    .insert({ ticket_id: ticketId, status: 'queued' })
    .returning<RunRow[]>('*');

  return reverseTransform({ row: row! });
};

// SKIP LOCKED lets concurrent claimers each take a different queued run instead of waiting
// on the same row; the status guard keeps a run from being claimed twice.
const CLAIM_NEXT_QUEUED_SQL = `
  UPDATE runs SET status = 'running', worker_id = ?, agent = ?, claimed_at = clock_timestamp()
  WHERE status = 'queued' AND id = (
    SELECT id FROM runs WHERE status = 'queued' ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING *`;

export const claimNextQueued = async ({
  db,
  workerId,
  agent,
}: {
  db: DbExecutor;
  workerId: string;
  agent: string;
}): Promise<Run | null> => {
  const result = await db.raw<{ rows: RunRow[] }>(CLAIM_NEXT_QUEUED_SQL, [workerId, agent]);
  const [row] = result.rows;

  return row ? reverseTransform({ row }) : null;
};

// clock_timestamp(), not now(): the final transaction also records run_finished, and the run
// must not read as finished before the events that precede it.
export const updateOne = async ({
  db,
  runId,
  status,
}: {
  db: DbExecutor;
  runId: number;
  status: 'succeeded' | 'failed';
}): Promise<Run> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId })
    .update({ status, finished_at: db.raw('clock_timestamp()') })
    .returning<RunRow[]>('*');

  if (!row) {
    throw new Error(`Run ${runId} is missing`);
  }

  return reverseTransform({ row });
};

// The newest run per ticket: DISTINCT ON keeps the first row of each ticket in this order.
export const findLatestByTicketIds = async ({
  db,
  ticketIds,
}: {
  db: DbExecutor;
  ticketIds: number[];
}): Promise<Run[]> => {
  const rows = await db<RunRow>(DbTables.Runs)
    .distinctOn('ticket_id')
    .whereIn('ticket_id', ticketIds)
    .orderBy([
      { column: 'ticket_id' },
      { column: 'created_at', order: 'desc' },
      { column: 'id', order: 'desc' },
    ]);

  return rows.map((row) => reverseTransform({ row }));
};
