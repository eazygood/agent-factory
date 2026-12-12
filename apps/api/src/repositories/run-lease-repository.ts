import type { Knex } from 'knex';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { RUN_RENEW_QUERY_TIMEOUT_MS } from '../entities/run-constants.ts';
import type { Run } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import { reverseTransform } from './run-row.ts';
import type { RunRow } from './run-row.ts';

type Lease = { db: DbExecutor; runId: number; workerId: string };

// The fence: every write is conditional on the run still being running and owned by this worker.
// A matched row returns the run, no row returns null, and null means the lease is lost. A
// database error is not a lost lease, so it is never caught here.
const updateOwned = async ({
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

// A run has no repo of its own, so the repo comes through its ticket. The repo's status is not
// filtered: the outcome of a pull request on a disconnected repo is still a fact.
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
