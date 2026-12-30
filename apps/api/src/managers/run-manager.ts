import type { Knex } from 'knex';

import type { Run, RunLiveness } from '../entities/run.ts';
import * as runClaimRepository from '../repositories/run-claim-repository.ts';
import type { ClaimNextQueuedInput } from '../repositories/run-claim-repository.ts';
import * as runLeaseRepository from '../repositories/run-lease-repository.ts';
import * as runRepository from '../repositories/run-repository.ts';

// The queueing, usage, pushed-commit, session-count and budget reads and writes live in their own
// files to keep each one short; they are re-exported here, so callers still reach every one as runManager.<name>.
export * from './run-manager-budget.ts';
export * from './run-manager-commits.ts';
export * from './run-manager-queue.ts';
export * from './run-manager-session-count.ts';
export * from './run-manager-usage.ts';

// The one way other managers reach runs, so the table has a single owner even
// while every call only passes through.
export const createOne = ({
  db,
  ticketId,
  agent,
}: {
  db: Knex;
  ticketId: number;
  agent?: string | undefined;
}): Promise<Run> => runRepository.createOne({ db, ticketId, agent });

export const claimNextQueued = ({
  db,
  workerId,
  agent,
  traceId,
}: ClaimNextQueuedInput): Promise<Run | null> =>
  runClaimRepository.claimNextQueued({ db, workerId, agent, traceId });

export const claimQueuedForAgent = ({
  db,
  ticketId,
  agent,
  sessionId,
}: {
  db: Knex;
  ticketId: number;
  agent: string;
  sessionId: string;
}): Promise<Run | null> =>
  runClaimRepository.claimQueuedForAgent({ db, ticketId, agent, sessionId });

export const findOne = ({ db, runId }: { db: Knex; runId: number }): Promise<Run | null> =>
  runRepository.findOne({ db, runId });

export const findManyLivenessByIds = ({
  db,
  runIds,
  leaseMs,
}: {
  db: Knex;
  runIds: number[];
  leaseMs: number;
}): Promise<RunLiveness[]> => runRepository.findManyLivenessByIds({ db, runIds, leaseMs });

export const findOneForUpdate = ({ db, runId }: { db: Knex; runId: number }): Promise<Run | null> =>
  runRepository.findOneForUpdate({ db, runId });

export const updateOne = ({
  db,
  runId,
  status,
}: {
  db: Knex;
  runId: number;
  status: 'succeeded' | 'failed';
}): Promise<Run> => runRepository.updateOne({ db, runId, status });

export const findLatestByTicketIds = ({
  db,
  ticketIds,
}: {
  db: Knex;
  ticketIds: number[];
}): Promise<Run[]> => runRepository.findLatestByTicketIds({ db, ticketIds });

export const findManyByTicketId = ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<Run[]> => runRepository.findManyByTicketId({ db, ticketId });

export const countCreatedInLastDayForRepo = ({
  db,
  repoId,
}: {
  db: Knex;
  repoId: number;
}): Promise<number> => runRepository.countCreatedInLastDayForRepo({ db, repoId });

type Lease = { db: Knex; runId: number; workerId: string };

// The fenced writes below return null when this worker no longer owns a running run: the lease
// is lost and the caller must stop.
export const renewLease = ({
  db,
  runId,
  workerId,
  timeoutMs,
}: Lease & { timeoutMs?: number | undefined }): Promise<Run | null> =>
  runLeaseRepository.renewLease({ db, runId, workerId, timeoutMs });

export const recordCheckFindings = ({
  db,
  runId,
  workerId,
  findings,
}: Lease & { findings: string }): Promise<Run | null> =>
  runLeaseRepository.recordCheckFindings({ db, runId, workerId, findings });

export const confirmLease = ({ db, runId, workerId }: Lease): Promise<Run | null> =>
  runLeaseRepository.confirmLease({ db, runId, workerId });

export const recordWorkspace = ({
  db,
  runId,
  workerId,
  workspacePath,
  logPath,
}: Lease & { workspacePath: string; logPath: string }): Promise<Run | null> =>
  runLeaseRepository.recordWorkspace({ db, runId, workerId, workspacePath, logPath });

export const recordBranch = ({
  db,
  runId,
  workerId,
  branch,
}: Lease & { branch: string }): Promise<Run | null> =>
  runLeaseRepository.recordBranch({ db, runId, workerId, branch });

export const recordPullRequest = ({
  db,
  runId,
  workerId,
  number,
  url,
}: Lease & { number: number; url: string }): Promise<Run | null> =>
  runLeaseRepository.recordPullRequest({ db, runId, workerId, number, url });

export const finishFenced = ({
  db,
  runId,
  workerId,
  status,
}: Lease & { status: 'succeeded' | 'failed' }): Promise<Run | null> =>
  runLeaseRepository.finishFenced({ db, runId, workerId, status });

export const findManyExpired = ({
  db,
  agent,
  leaseMs,
}: {
  db: Knex.Transaction;
  agent: string;
  leaseMs: number;
}): Promise<Run[]> => runLeaseRepository.findManyExpired({ db, agent, leaseMs });

export const requeueExpired = ({
  db,
  runId,
}: {
  db: Knex.Transaction;
  runId: number;
}): Promise<Run | null> => runLeaseRepository.requeueExpired({ db, runId });

export const failExpired = ({
  db,
  runId,
}: {
  db: Knex.Transaction;
  runId: number;
}): Promise<Run | null> => runLeaseRepository.failExpired({ db, runId });

export const findOneByPullRequest = ({
  db,
  repoGithubId,
  number,
}: {
  db: Knex;
  repoGithubId: number;
  number: number;
}): Promise<Run | null> => runLeaseRepository.findOneByPullRequest({ db, repoGithubId, number });

export const failActive = ({
  db,
  runId,
}: {
  db: Knex.Transaction;
  runId: number;
}): Promise<Run | null> => runLeaseRepository.failActive({ db, runId });
