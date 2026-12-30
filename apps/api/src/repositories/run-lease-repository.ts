import type { Knex } from 'knex';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { RUN_RENEW_QUERY_TIMEOUT_MS } from '../entities/run-constants.ts';
import type { Run } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import { updateOwned } from './run-fenced-update.ts';
import type { Lease } from './run-fenced-update.ts';
import { reverseTransform } from './run-row.ts';
import type { RunRow } from './run-row.ts';

// The database clock, never a JS date, so heartbeats and the sweep's cut-off share one clock.
// The only fenced write with a timeout: it runs on a timer, and a hung connection would leave
// the heartbeat's in-flight flag set for good. A timeout rejects, which is never a lost lease.
export const renewLease = ({
  db,
  runId,
  workerId,
  timeoutMs = RUN_RENEW_QUERY_TIMEOUT_MS,
}: Lease & { timeoutMs?: number | undefined }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: { heartbeat_at: db.raw('clock_timestamp()') },
    timeoutMs,
  });

// The fence for an event that must not land once the sweep has taken the run. It is the
// heartbeat's write without the heartbeat's timeout: the owner writing is proof it is alive.
export const confirmLease = ({ db, runId, workerId }: Lease): Promise<Run | null> =>
  updateOwned({ db, runId, workerId, changes: { heartbeat_at: db.raw('clock_timestamp()') } });

export const recordCheckFindings = ({ findings, ...lease }: Lease & { findings: string }) =>
  updateOwned({ ...lease, changes: { check_findings: findings } });

export const recordWorkspace = ({
  db,
  runId,
  workerId,
  workspacePath,
  logPath,
}: Lease & { workspacePath: string; logPath: string }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: { workspace_path: workspacePath, log_path: logPath },
  });

export const recordBranch = ({
  db,
  runId,
  workerId,
  branch,
}: Lease & { branch: string }): Promise<Run | null> =>
  updateOwned({ db, runId, workerId, changes: { branch } });

export const recordPullRequest = ({
  db,
  runId,
  workerId,
  number,
  url,
}: Lease & { number: number; url: string }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: { pull_request_number: number, pull_request_url: url },
  });

// The status guard in updateOwned is what stops a second finish from rewriting finished_at.
export const finishFenced = ({
  db,
  runId,
  workerId,
  status,
}: Lease & { status: 'succeeded' | 'failed' }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: { status, finished_at: db.raw('clock_timestamp()') },
  });

// NULL heartbeat_at never satisfies `<`, so a run with no heartbeat is not expired. The agent
// filter keeps the sweep off other agents' runs, and the row locks only mean something inside
// a transaction, hence the type: a concurrent sweep skips the runs this one holds.
const FIND_MANY_EXPIRED_SQL = `
  SELECT * FROM runs
  WHERE status = 'running' AND agent = ?
    AND heartbeat_at < clock_timestamp() - (? * interval '1 millisecond')
  ORDER BY heartbeat_at, id
  FOR UPDATE SKIP LOCKED`;

export const findManyExpired = async ({
  db,
  agent,
  leaseMs,
}: {
  db: Knex.Transaction;
  agent: string;
  leaseMs: number;
}): Promise<Run[]> => {
  const result = await db.raw<{ rows: RunRow[] }>(FIND_MANY_EXPIRED_SQL, [agent, leaseMs]);

  return result.rows.map((row) => reverseTransform({ row }));
};

// The sweep's write for a run whose worker died but which has sessions left. It is not the
// owner's fenced write: the owner is gone, so the guard is that the run is still running, under
// the row lock findManyExpired holds. A session that started but never wrote its final usage lost
// some of it, so from here on the total is only a floor.
const SESSION_LOST_ITS_USAGE_SQL = 'agent_started_at IS NOT NULL AND usage_final_at IS NULL';

export const requeueExpired = async ({
  db,
  runId,
}: {
  db: Knex.Transaction;
  runId: number;
}): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId, status: 'running' })
    .update({
      status: 'queued',
      worker_id: null,
      heartbeat_at: null,
      claimed_at: null,
      usage_incomplete: db.raw(`usage_incomplete OR (${SESSION_LOST_ITS_USAGE_SQL})`),
    })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

// The sweep's write for a run whose worker died and which has no session left: the guard is the
// same as for requeueExpired. Null means the run was no longer running.
export const failExpired = async ({
  db,
  runId,
}: {
  db: Knex.Transaction;
  runId: number;
}): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId, status: 'running' })
    .update({ status: 'failed', finished_at: db.raw('clock_timestamp()') })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

// The repo comes through the ticket, its status unfiltered: an outcome on a disconnected repo is
// still a fact. The newest run with the number wins, as a ticket's runs share one pull request; a
// retry in flight may not hold it yet, and that retry's end leaves the outcome's stage alone.
export const findOneByPullRequest = async ({
  db,
  repoGithubId,
  number,
}: {
  db: DbExecutor;
  repoGithubId: number;
  number: number;
}): Promise<Run | null> => {
  const row = await db(DbTables.Runs)
    .join(DbTables.Tickets, `${DbTables.Tickets}.id`, `${DbTables.Runs}.ticket_id`)
    .join(DbTables.Repos, `${DbTables.Repos}.id`, `${DbTables.Tickets}.repo_id`)
    .where(`${DbTables.Repos}.github_id`, repoGithubId)
    .andWhere(`${DbTables.Runs}.pull_request_number`, number)
    .orderBy(`${DbTables.Runs}.id`, 'desc')
    .first<RunRow | undefined>(`${DbTables.Runs}.*`);

  return row ? reverseTransform({ row }) : null;
};

// The dashboard's stop: not fenced on a worker, because the owner is exactly who loses the lease.
// Null means the run had already ended.
export const failActive = async ({
  db,
  runId,
}: {
  db: Knex.Transaction;
  runId: number;
}): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId })
    .whereIn('status', ['queued', 'running'])
    .update({ status: 'failed', finished_at: db.raw('clock_timestamp()') })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};
