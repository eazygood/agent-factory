import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import { WORKSPACE_RETENTION_DAYS } from '../entities/run-constants.ts';
import type { RunPorts } from '../entities/run-ports.ts';
import { runLeaseManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';
import { cleanOrphanContainers } from './orphan-cleanup.ts';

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

// Requeues or fails the headless runs whose worker stopped renewing, once at start and then on a
// timer. It never throws and never stacks: a sweep that is still running makes the next tick a
// no-op, so a slow database cannot pile sweeps up, and nothing here can hold up claiming a run.
// The one exception is `ready`: the worker waits for it before its first claim, so the cleanup of
// its own old containers cannot meet a container that its new run has just started.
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
}): { ready: Promise<void>; stop: () => Promise<void> } => {
  let inFlight: Promise<void> | null = null;

  const cleanUp = ({ atStart }: { atStart: boolean }): Promise<void> =>
    cleanOrphanContainers({
      db,
      janitor: ports.janitor,
      workerId,
      leaseMs: intervals.leaseMs,
      atStart,
      logger,
    });

  const sweepOnce = async (): Promise<void> => {
    let swept = 0;

    try {
      swept = await runLeaseManager.sweepExpiredRuns({
        db,
        agent: HEADLESS_AGENT_NAME,
        leaseMs: intervals.leaseMs,
        actor: workerId,
      });

      if (swept > 0) {
        logger.info({ workerId, swept }, 'requeued or failed runs whose worker stopped renewing');
      }
    } catch (error: unknown) {
      logger.error({ err: error }, 'lease sweep failed');
    }

    // A swept run may have left a container behind; the cleanup also catches a heartbeat that
    // went stale between sweeps.
    if (swept > 0) {
      await cleanUp({ atStart: false });
    }
  };

  // The catch is for a logger that throws: a timer callback must never reject.
  const track = ({ work }: { work: () => Promise<void> }): void => {
    if (inFlight) {
      return;
    }

    inFlight = work()
      .catch(() => undefined)
      .finally(() => {
        inFlight = null;
      });
  };

  const timer = setInterval(() => track({ work: sweepOnce }), intervals.sweepMs);
  const retention = removeStaleWorkspaces({ ports, logger }).catch(() => undefined);
  const ready = cleanUp({ atStart: true }).catch(() => undefined);

  track({ work: () => ready.then(sweepOnce) });

  return {
    ready,
    stop: async () => {
      clearInterval(timer);
      await Promise.all([inFlight, retention, ready]);
    },
  };
};
