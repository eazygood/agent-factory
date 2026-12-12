import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import { WORKSPACE_RETENTION_DAYS } from '../entities/run-constants.ts';
import type { RunPorts } from '../entities/run-ports.ts';
import { runLeaseManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';

export type HeadlessIntervals = {
  heartbeatMs: number;
  sweepMs: number;
  pollMs: number;
  leaseMs: number;
};

// Only counts are logged: a sweep or a removal names runs and paths nobody needs in a log line.
const removeStaleWorkspaces = async ({
  ports,
  logger,
}: {
  ports: RunPorts;
  logger: Logger;
}): Promise<void> => {
  try {
    const removed = await ports.workspace.removeOlderThan({ days: WORKSPACE_RETENTION_DAYS });

    if (removed > 0) {
      logger.info({ removed }, 'removed workspaces past the retention');
    }
  } catch (error: unknown) {
    logger.error({ err: error }, 'workspace retention failed');
  }
};

// Fails the headless runs whose worker stopped renewing, once at start and then on a timer. It
// never throws and never stacks: a sweep that is still running makes the next tick a no-op, so
// a slow database cannot pile sweeps up, and nothing here can hold up claiming a run.
export const startMaintenance = ({
  db,
  ports,
  workerId,
  intervals,
  logger,
}: {
  db: Knex;
  ports: RunPorts;
  workerId: string;
  intervals: HeadlessIntervals;
  logger: Logger;
}): { stop: () => Promise<void> } => {
  let inFlight: Promise<void> | null = null;

  const sweepOnce = async (): Promise<void> => {
    try {
      const failed = await runLeaseManager.sweepExpiredRuns({
        db,
        agent: HEADLESS_AGENT_NAME,
        leaseMs: intervals.leaseMs,
        actor: workerId,
      });

      if (failed > 0) {
        logger.info({ workerId, failed }, 'failed runs whose worker stopped renewing');
      }
    } catch (error: unknown) {
      logger.error({ err: error }, 'lease sweep failed');
    }
  };

  // The catch is for a logger that throws: a timer callback must never reject.
  const sweep = (): void => {
    if (inFlight) {
      return;
    }

    inFlight = sweepOnce()
      .catch(() => undefined)
      .finally(() => {
        inFlight = null;
      });
  };

  const timer = setInterval(sweep, intervals.sweepMs);
  const retention = removeStaleWorkspaces({ ports, logger }).catch(() => undefined);

  sweep();

  return {
    stop: async () => {
      clearInterval(timer);
      await Promise.all([inFlight, retention]);
    },
  };
};
