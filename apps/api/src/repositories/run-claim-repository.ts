import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { Run } from '../entities/run.ts';
import { MAX_AGENT_SESSIONS } from '../entities/run-constants.ts';
import { reverseTransform } from './run-row.ts';
import type { RunRow } from './run-row.ts';

// Nobody claims a run of a repo that is not connected. The check sits in the locking subquery,
// so such a run is skipped and stays queued.
const REPO_IS_CONNECTED_SQL = `EXISTS (
      SELECT 1 FROM tickets t JOIN repos r ON r.id = t.repo_id
      WHERE t.id = runs.ticket_id AND r.status = 'connected')`;

// SKIP LOCKED lets concurrent claimers each take a different queued run instead of waiting
// on the same row; the status guard keeps a run from being claimed twice. The agent filter and the
// session cap live inside the locking subquery, so a run that is not this worker's, or that used
// up its sessions, is skipped and stays queued. An unreserved run (agent NULL) is the simulated
// agent's alone. COALESCE keeps the first claim's trace id, so every claim of a requeued run joins
// one trace, and a claim without tracing (a null id) cannot erase it.
const CLAIM_NEXT_QUEUED_SQL = `
  UPDATE runs SET status = 'running', worker_id = ?, agent = ?, trace_id = COALESCE(trace_id, ?),
    claimed_at = clock_timestamp(), heartbeat_at = clock_timestamp(),
    claim_count = claim_count + 1, sessions_started = sessions_started + 1
  WHERE status = 'queued' AND id = (
    SELECT id FROM runs
    WHERE status = 'queued' AND (agent = ? OR (? = 'simulated' AND agent IS NULL))
      AND sessions_started < ?
      AND ${REPO_IS_CONNECTED_SQL}
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED LIMIT 1)
  RETURNING *`;

export type ClaimNextQueuedInput = {
  db: DbExecutor;
  workerId: string;
  agent: string;
  traceId: string | null;
};

export const claimNextQueued = async ({
  db,
  workerId,
  agent,
  traceId,
}: ClaimNextQueuedInput): Promise<Run | null> => {
  const result = await db.raw<{ rows: RunRow[] }>(CLAIM_NEXT_QUEUED_SQL, [
    workerId,
    agent,
    traceId,
    agent,
    agent,
    MAX_AGENT_SESSIONS,
  ]);
  const [row] = result.rows;

  return row ? reverseTransform({ row }) : null;
};

// Same shape as the claim above, scoped to one ticket and one reserved agent. It leaves agent
// alone: intake already stored it, and the filter on it is what keeps another agent out.
const CLAIM_QUEUED_FOR_AGENT_SQL = `
  UPDATE runs SET status = 'running', worker_id = ?,
    claimed_at = clock_timestamp(), heartbeat_at = clock_timestamp()
  WHERE status = 'queued' AND id = (
    SELECT id FROM runs
    WHERE ticket_id = ? AND status = 'queued' AND agent = ?
      AND ${REPO_IS_CONNECTED_SQL}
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
