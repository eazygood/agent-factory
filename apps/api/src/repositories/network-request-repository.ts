import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import {
  MAX_HOST_ASKS_PER_RUN,
  NetworkRequestStatusSchema,
  type NetworkDecision,
  type NetworkRequest,
} from '../entities/network-request.ts';
import { DbTables } from './db-tables.ts';

type NetworkRequestRow = {
  id: string;
  run_id: number;
  ticket_id: number;
  host: string;
  status: string;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
};

// The first key of the two-key advisory lock, so a run id cannot collide with another lock.
const RUN_ASKS_LOCK_KEY = 1804;

const reverseTransform = ({ row }: { row: NetworkRequestRow }): NetworkRequest => ({
  id: Number(row.id),
  runId: row.run_id,
  ticketId: row.ticket_id,
  host: row.host,
  status: NetworkRequestStatusSchema.parse(row.status),
  decidedBy: row.decided_by,
  decidedAt: row.decided_at,
  createdAt: row.created_at,
});

// Held until the transaction ends, so refusals that arrive together count each other.
export const lockRunAsks = async ({ db, runId }: { db: DbExecutor; runId: number }) => {
  await db.raw('SELECT pg_advisory_xact_lock(?, ?)', [RUN_ASKS_LOCK_KEY, runId]);
};

// Null means the run already asked for this host or has no asks left.
export const createOneUnderCap = async ({
  db,
  runId,
  ticketId,
  host,
}: {
  db: DbExecutor;
  runId: number;
  ticketId: number;
  host: string;
}): Promise<NetworkRequest | null> => {
  const { rows } = await db.raw<{ rows: NetworkRequestRow[] }>(
    `INSERT INTO ?? (run_id, ticket_id, host)
     SELECT ?, ?, ? WHERE (SELECT count(*) FROM ?? WHERE run_id = ?) < ?
     ON CONFLICT (run_id, host) DO NOTHING RETURNING *`,
    [
      DbTables.NetworkRequests,
      runId,
      ticketId,
      host,
      DbTables.NetworkRequests,
      runId,
      MAX_HOST_ASKS_PER_RUN,
    ],
  );

  return rows[0] ? reverseTransform({ row: rows[0] }) : null;
};

export const updateOnePending = async ({
  db,
  id,
  status,
  decidedBy,
}: {
  db: DbExecutor;
  id: number;
  status: NetworkDecision;
  decidedBy: string;
}): Promise<NetworkRequest | null> => {
  const [row] = await db(DbTables.NetworkRequests)
    .where({ id, status: 'pending' })
    .update({ status, decided_by: decidedBy, decided_at: db.fn.now() })
    .returning<NetworkRequestRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

export const findOne = async ({
  db,
  id,
}: {
  db: DbExecutor;
  id: number;
}): Promise<NetworkRequest | null> => {
  const row = await db(DbTables.NetworkRequests)
    .where({ id })
    .first<NetworkRequestRow | undefined>();

  return row ? reverseTransform({ row }) : null;
};

export const findAllowedHostsByTicket = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<string[]> => {
  const rows = await db(DbTables.NetworkRequests)
    .distinct<{ host: string }[]>('host')
    .where({ ticket_id: ticketId, status: 'allowed' })
    .orderBy('host');

  return rows.map(({ host }) => host);
};
