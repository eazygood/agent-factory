import type { Knex } from 'knex';

import type { CodingAgent } from '../entities/coding-agent.ts';
import type { RunPorts } from '../entities/run-ports.ts';
import { githubManager, runManager, type workerManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';
import { startHeartbeat } from './heartbeat.ts';

// Best effort: the ticket's earlier checkouts are dead weight, but failing to remove one must
// not stop the new run. Their logs stay: a failed run's log is the post-mortem, and only the
// retention sweep may delete it.
const removeEarlierWorkspaces = async ({
  db,
  claim,
  ports,
  logger,
}: {
  db: Knex;
  claim: workerManager.ClaimedRun;
  ports: RunPorts;
  logger: Logger;
}): Promise<void> => {
  try {
    const runs = await runManager.findManyByTicketId({ db, ticketId: claim.ticket.id });
    const earlierRunIds = runs.map(({ id }) => id).filter((id) => id !== claim.run.id);

    for (const runId of earlierRunIds) {
      await ports.workspace.remove({ runId });
    }
  } catch (error: unknown) {
    logger.error({ err: error, runId: claim.run.id }, 'removing earlier workspaces failed');
  }
};

// The heartbeat calls this inside a timer tick that nothing catches, so not even a logger that
// throws may leave it.
const warnLeaseLost = ({
  logger,
  runId,
  workerId,
}: {
  logger: Logger;
  runId: number;
  workerId: string;
}): void => {
  try {
    logger.warn({ runId, workerId }, 'lease lost, stopping the run');
  } catch {
    // Nothing is left to report it to.
  }
};

// One claimed run, start to finish. The heartbeat starts first so that nothing after the claim,
// slow cleanup included, spends the lease. A lost lease aborts the run's own signal, which
// reaches the agent and every step the same way an operator's stop does; the worker's signal
// is chained in so that stop still works. The heartbeat is stopped, and its last renewal has
// settled, however the run ends.
export const workHeadlessClaim = async ({
  db,
  claim,
  agent,
  ports,
  workerId,
  owner,
  secrets,
  signal,
  logger,
  heartbeatMs,
}: {
  db: Knex;
  claim: workerManager.ClaimedRun;
  agent: CodingAgent;
  ports: RunPorts;
  workerId: string;
  owner: string;
  secrets: readonly string[];
  signal: AbortSignal;
  logger: Logger;
  heartbeatMs: number;
}): Promise<void> => {
  const runId = claim.run.id;
  const lost = new AbortController();
  const heartbeat = startHeartbeat({
    renew: async () => (await runManager.renewLease({ db, runId, workerId })) !== null,
    intervalMs: heartbeatMs,
    onLost: () => {
      lost.abort();
      warnLeaseLost({ logger, runId, workerId });
    },
    logger,
  });

  try {
    await removeEarlierWorkspaces({ db, claim, ports, logger });
    await githubManager.runPipelineManager.workClaimedHeadlessRun({
      db,
      claim,
      agent,
      ports,
      workerId,
      owner,
      signal: AbortSignal.any([signal, lost.signal]),
      logger,
      secrets,
    });
  } finally {
    await heartbeat.stop();
  }
};
