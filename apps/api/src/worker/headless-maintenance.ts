import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import { WORKSPACE_RETENTION_DAYS } from '../entities/run-constants.ts';
import type { RunPorts } from '../entities/run-ports.ts';
import { githubManager, runLeaseManager } from '../managers/index.ts';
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

// Runs one job at a time: a tick that finds the previous run still going does nothing, so a slow
// database or GitHub cannot pile runs up. Each job gets its own slot, so a slow one never holds
// up another. The catch is for a logger that throws: a timer callback must never reject.
const nonOverlappingSlot = (): {
  run: (input: { work: () => Promise<void> }) => void;
  pending: () => Promise<void> | null;
} => {
  let inFlight: Promise<void> | null = null;

  return {
    run: ({ work }) => {
      if (inFlight) {
        return;
      }

      inFlight = work()
        .catch(() => undefined)
        .finally(() => {
          inFlight = null;
        });
    },
    pending: () => inFlight,
  };
};

// Requeues or fails the headless runs whose worker stopped renewing, and refreshes the merge
// conflict flags of the pull requests waiting in review, once at start and then on a timer. It
// never throws and never stacks, and nothing here can hold up claiming a run.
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
  const leaseSweepSlot = nonOverlappingSlot();
  const mergeConflictSlot = nonOverlappingSlot();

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

  const refreshMergeConflictsOnce = async (): Promise<void> => {
    try {
      const flipped = await githubManager.mergeConflictManager.refreshMergeConflicts({
        db,
        github: ports.github,
        actor: workerId,
        logger,
      });

      if (flipped > 0) {
        logger.info({ workerId, flipped }, 'updated merge conflict flags');
      }

      const checksFlipped = await githubManager.pullRequestChecksManager.refreshFailedChecks({
        db,
        github: ports.github,
        actor: workerId,
        logger,
      });

      if (checksFlipped > 0) {
        logger.info({ workerId, flipped: checksFlipped }, 'updated failed checks flags');
      }
    } catch (error: unknown) {
      logger.error({ err: error }, 'merge conflict or checks refresh failed');
    }
  };

  const tick = (): void => {
    leaseSweepSlot.run({ work: sweepOnce });
    mergeConflictSlot.run({ work: refreshMergeConflictsOnce });
  };

  const timer = setInterval(tick, intervals.sweepMs);
  const retention = removeStaleWorkspaces({ ports, logger }).catch(() => undefined);
  const ready = cleanUp({ atStart: true }).catch(() => undefined);

  leaseSweepSlot.run({ work: () => ready.then(sweepOnce) });
  mergeConflictSlot.run({ work: refreshMergeConflictsOnce });

  return {
    ready,
    stop: async () => {
      clearInterval(timer);
      await Promise.all([leaseSweepSlot.pending(), mergeConflictSlot.pending(), retention, ready]);
    },
  };
};
