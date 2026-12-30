import { RunStatusSchema } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { Run, RunLiveness, RunReview } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import { reverseTransform } from './run-row.ts';
import type { RunRow } from './run-row.ts';

// An agent given here reserves the run for that agent; the claims in run-claim-repository honour it.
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

export const findOne = async ({
  db,
  runId,
}: {
  db: DbExecutor;
  runId: number;
}): Promise<Run | null> => {
  const row = await db<RunRow>(DbTables.Runs).where({ id: runId }).first();

  return row ? reverseTransform({ row }) : null;
};

// The database decides what is stale, with the clock that writes heartbeat_at and that the sweep
// reads (see findManyExpired), so a worker whose clock drifted cannot condemn a live run. A run
// with no heartbeat is not stale, as for the sweep.
const STALE_SQL = `COALESCE(heartbeat_at < clock_timestamp() - (? * interval '1 millisecond'), false) AS stale`;

type LivenessRow = { id: number; status: string; worker_id: string | null; stale: boolean };

// One read for many runs. An id with no run is simply absent from the result.
export const findManyLivenessByIds = async ({
  db,
  runIds,
  leaseMs,
}: {
  db: DbExecutor;
  runIds: number[];
  leaseMs: number;
}): Promise<RunLiveness[]> => {
  const rows = await db<RunRow>(DbTables.Runs)
    .select<LivenessRow[]>('id', 'status', 'worker_id', db.raw(STALE_SQL, [leaseMs]))
    .whereIn('id', runIds);

  return rows.map(({ id, status, worker_id: workerId, stale }) => ({
    id,
    status: RunStatusSchema.parse(status),
    workerId,
    stale,
  }));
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

// Newest first, the same order findLatestByTicketIds takes its first row from.
export const findManyByTicketId = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<Run[]> => {
  const rows = await db<RunRow>(DbTables.Runs)
    .where({ ticket_id: ticketId })
    .orderBy([
      { column: 'created_at', order: 'desc' },
      { column: 'id', order: 'desc' },
    ]);

  return rows.map((row) => reverseTransform({ row }));
};

// Null means the ticket already has a queued or running run: the partial unique index
// runs_one_active_per_ticket decides, so no caller checks first and inserts second.
const CREATE_ONE_IF_NONE_ACTIVE_SQL = `
  INSERT INTO runs (ticket_id, status, agent, review_id, reviewed_commit, resolves_conflicts, fixes_checks)
  VALUES (?, 'queued', ?, ?, ?, ?, ?)
  ON CONFLICT (ticket_id) WHERE status IN ('queued','running') DO NOTHING
  RETURNING *`;

export const createOneIfNoneActive = async ({
  db,
  ticketId,
  agent,
  review,
  resolvesConflicts = false,
  fixesChecks = false,
}: {
  db: DbExecutor;
  ticketId: number;
  agent: string;
  review?: RunReview | null | undefined;
  resolvesConflicts?: boolean | undefined;
  fixesChecks?: boolean | undefined;
}): Promise<Run | null> => {
  const result = await db.raw<{ rows: RunRow[] }>(CREATE_ONE_IF_NONE_ACTIVE_SQL, [
    ticketId,
    agent,
    review?.id ?? null,
    review?.commit ?? null,
    resolvesConflicts,
    fixesChecks,
  ]);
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
