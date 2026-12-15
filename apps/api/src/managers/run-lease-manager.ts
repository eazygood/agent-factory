import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { WORKER_STOPPED_MESSAGE } from '../entities/run-constants.ts';
import type { ManagedContainer } from '../entities/run-ports.ts';
import * as runManager from './run-manager.ts';
import * as timelineManager from './timeline-manager.ts';

// One transaction holds every lock, so a run is failed, its ticket moved and run_finished
// recorded together or not at all. The sweeper does not own these runs, so it finishes them
// with a plain write under the row lock; the owner's fenced writes then find the run failed
// and get null, which is how a worker that was only slow learns it lost the lease.
export const sweepExpiredRuns = ({
  db,
  agent,
  leaseMs,
  actor,
}: {
  db: Knex;
  agent: string;
  leaseMs: number;
  actor: string;
}): Promise<number> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const expired = await runManager.findManyExpired({ db: trx, agent, leaseMs });

      for (const run of expired) {
        await runManager.updateOne({ db: trx, runId: run.id, status: 'failed' });
        await timelineManager.recordEvent({
          db: trx,
          event: {
            ticketId: run.ticketId,
            runId: run.id,
            actor,
            type: 'run_finished',
            message: WORKER_STOPPED_MESSAGE,
            simulated: false,
            payload: null,
          },
          stage: 'failed',
        });
      }

      return expired.length;
    },
  });

// The names of the containers nobody is working for. A container is kept only when its run is
// still running and its heartbeat is fresh, whoever owns it; at start, a container labelled with
// this worker's own id is an orphan too, because the process that started it is gone. One read
// for all of them, and nothing is written.
export const selectOrphanContainers = async ({
  db,
  containers,
  workerId,
  atStart,
  leaseMs,
}: {
  db: Knex;
  containers: ManagedContainer[];
  workerId: string;
  atStart: boolean;
  leaseMs: number;
}): Promise<string[]> => {
  if (containers.length === 0) {
    return [];
  }

  const runIds = containers.flatMap(({ runId }) => (runId === null ? [] : [runId]));
  const runs = await runManager.findManyLivenessByIds({
    db,
    runIds: [...new Set(runIds)],
    leaseMs,
  });
  const runsById = new Map(runs.map((run) => [run.id, run]));

  const isOrphan = ({ runId, workerId: ownerId }: ManagedContainer): boolean => {
    if (atStart && ownerId === workerId) {
      return true;
    }

    const run = runId === null ? undefined : runsById.get(runId);

    return run === undefined || run.status !== 'running' || run.stale;
  };

  return containers.filter((container) => isOrphan(container)).map(({ name }) => name);
};
