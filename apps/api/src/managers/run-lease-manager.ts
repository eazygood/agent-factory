import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { WORKER_STOPPED_MESSAGE } from '../entities/run-constants.ts';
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
