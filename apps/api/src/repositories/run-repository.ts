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
