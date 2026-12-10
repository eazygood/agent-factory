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

// An agent given here reserves the run for that agent; the claim filter below honours it.
export const createOne = async ({
  db,
  ticketId,
  agent,
}: {
  db: DbExecutor;
  ticketId: number;
  agent?: string | undefined;
}): Promise<Run> => {
  const [row] = await db(DbTables.Runs)
    .insert({ ticket_id: ticketId, status: 'queued', agent: agent ?? null })
    .returning<RunRow[]>('*');

  return reverseTransform({ row: row! });
};

// SKIP LOCKED lets concurrent claimers each take a different queued run instead of waiting
// on the same row; the status guard keeps a run from being claimed twice. A run reserved for
// another agent is invisible to this claimer, so the filter lives inside the locking subquery.
const CLAIM_NEXT_QUEUED_SQL = `
  UPDATE runs SET status = 'running', worker_id = ?, agent = ?, claimed_at = clock_timestamp()
  WHERE status = 'queued' AND id = (
    SELECT id FROM runs WHERE status = 'queued' AND (agent IS NULL OR agent = ?)
    ORDER BY created_at, id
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
  const result = await db.raw<{ rows: RunRow[] }>(CLAIM_NEXT_QUEUED_SQL, [workerId, agent, agent]);
  const [row] = result.rows;

  return row ? reverseTransform({ row }) : null;
};

// Same shape as the claim above, scoped to one ticket and one reserved agent. It leaves agent
// alone: intake already stored it, and the filter on it is what keeps another agent out.
const CLAIM_QUEUED_FOR_AGENT_SQL = `
  UPDATE runs SET status = 'running', worker_id = ?, claimed_at = clock_timestamp()
  WHERE status = 'queued' AND id = (
    SELECT id FROM runs WHERE ticket_id = ? AND status = 'queued' AND agent = ?
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING *`;

export const claimQueuedForAgent = async ({
  db,
  ticketId,
  agent,
  sessionId,
}: {
  db: DbExecutor;
  ticketId: number;
  agent: string;
  sessionId: string;
}): Promise<Run | null> => {
  const result = await db.raw<{ rows: RunRow[] }>(CLAIM_QUEUED_FOR_AGENT_SQL, [
    sessionId,
    ticketId,
    agent,
  ]);
  const [row] = result.rows;

  return row ? reverseTransform({ row }) : null;
};

// The row lock only means something inside a transaction: a concurrent finish waits here, so
// the status check and the write that follows both see the same run state.
export const findOneForUpdate = async ({
  db,
  runId,
}: {
  db: DbExecutor;
  runId: number;
}): Promise<Run | null> => {
  const row = await db<RunRow>(DbTables.Runs).where({ id: runId }).forUpdate().first();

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

// Null means the ticket already has a queued or running run: the partial unique index
// runs_one_active_per_ticket decides, so no caller checks first and inserts second.
const CREATE_ONE_IF_NONE_ACTIVE_SQL = `
  INSERT INTO runs (ticket_id, status, agent) VALUES (?, 'queued', ?)
  ON CONFLICT (ticket_id) WHERE status IN ('queued','running') DO NOTHING
  RETURNING *`;

export const createOneIfNoneActive = async ({
  db,
  ticketId,
  agent,
}: {
  db: DbExecutor;
  ticketId: number;
  agent: string;
}): Promise<Run | null> => {
  const result = await db.raw<{ rows: RunRow[] }>(CREATE_ONE_IF_NONE_ACTIVE_SQL, [ticketId, agent]);
  const [row] = result.rows;

  return row ? reverseTransform({ row }) : null;
};

// A run has no repo of its own, so the repo comes through its ticket.
export const countCreatedInLastDayForRepo = async ({
  db,
  repoId,
}: {
  db: DbExecutor;
  repoId: number;
}): Promise<number> => {
  const row = await db(DbTables.Runs)
    .join(DbTables.Tickets, `${DbTables.Tickets}.id`, `${DbTables.Runs}.ticket_id`)
    .where(`${DbTables.Tickets}.repo_id`, repoId)
    .andWhere(`${DbTables.Runs}.created_at`, '>', db.raw("now() - interval '1 day'"))
    .count({ total: '*' })
    .first<{ total: string }>();

  return Number(row?.total ?? 0);
};
