import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import type { ManagedContainer } from '../entities/run-ports.ts';
import { endExpiredRun } from './run-lease-expiry.ts';
import * as runManager from './run-manager.ts';

// One transaction holds every lock, so a run is requeued or failed, its ticket moved and its
// events recorded together or not at all. The sweeper does not own these runs, so it writes them
// with plain writes under the row lock; the owner's fenced writes then find the run queued or
// failed and get null, which is how a worker that was only slow learns it lost the lease. A run
// with sessions left goes back to the queue, one that used them all fails. Returns how many runs
// it requeued or failed.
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
      let ended = 0;

      for (const run of expired) {
        if (await endExpiredRun({ db: trx, run, actor })) {
          ended += 1;
        }
      }

      return ended;
    },
  });

// The names of the containers nobody is working for. A container is kept only when its run is
// still running, its heartbeat is fresh and the run's current worker is the one the container is
// labelled with: a requeued run another worker has claimed is not served by the container of
// the worker that died. At start, a container labelled with this worker's own id is an orphan
// too, because the process that started it is gone. One read for all of them, and nothing is
// written.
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

    return run === undefined || run.status !== 'running' || run.stale || run.workerId !== ownerId;
  };

  return containers.filter((container) => isOrphan(container)).map(({ name }) => name);
};
