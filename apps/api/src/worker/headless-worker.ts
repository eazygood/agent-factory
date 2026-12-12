import type { Knex } from 'knex';

import type { CodingAgent } from '../entities/coding-agent.ts';
import type { RunPorts } from '../entities/run-ports.ts';
import { workerManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';
import { startMaintenance, type HeadlessIntervals } from './headless-maintenance.ts';
import { workHeadlessClaim } from './headless-run.ts';
import { runWorkerLoop } from './worker-loop.ts';

export type { HeadlessIntervals } from './headless-maintenance.ts';

// Claims only the headless agent's runs, one at a time. Resolves after the run in flight has
// reached a final state and its last lease renewal and the sweeps have settled: nothing here
// outlives the call, so the caller can close the database straight afterwards.
export const runHeadlessWorker = async ({
  db,
  ports,
  agent,
  workerId,
  owner,
  secrets,
  signal,
  logger,
  intervals,
}: {
  db: Knex;
  ports: RunPorts;
  agent: CodingAgent;
  workerId: string;
  owner: string;
  secrets: readonly string[];
  signal: AbortSignal;
  logger: Logger;
  intervals: HeadlessIntervals;
}): Promise<void> => {
  const workNext = async (): Promise<boolean> => {
    const claim = await workerManager.claimNextRun({ db, workerId, agent });

    if (!claim) {
      return false;
    }

    await workHeadlessClaim({
      db,
      claim,
      agent,
      ports,
      workerId,
      owner,
      secrets,
      signal,
      logger,
      heartbeatMs: intervals.heartbeatMs,
    });

    return true;
  };

  const maintenance = startMaintenance({ db, ports, workerId, intervals, logger });

  try {
    await runWorkerLoop({ workNext, pollIntervalMs: intervals.pollMs, signal, logger });
  } finally {
    await maintenance.stop();
  }
};
