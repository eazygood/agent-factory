import type { Knex } from 'knex';

import type { CodingAgent } from '../entities/coding-agent.ts';
import { errorCodeOf } from '../entities/error-code.ts';
import type { ModelAccessHost, RunPorts } from '../entities/run-ports.ts';
import { workerManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';
import { startMaintenance, type HeadlessIntervals } from './headless-maintenance.ts';
import { workHeadlessClaim } from './headless-run.ts';
import { runWorkerLoop } from './worker-loop.ts';

export type { HeadlessIntervals } from './headless-maintenance.ts';

// Fixed on purpose: the cause carries the address the OS refused, which is all there is to say.
const PROXY_START_FAILED =
  'The model proxy could not start; check FACTORY_MODEL_PROXY_BIND_HOST and FACTORY_MODEL_PROXY_CONNECT_HOST';

// Fixed on purpose: docker's text carries host paths and whatever the VM printed. The code is logged.
const MOUNT_CHECK_FAILED =
  'The Docker VM cannot see the workspaces directory, or the agent image is missing. ' +
  'See docs/agent_docs/testing.md (Docker mounts).';

const startProxy = async ({ proxy }: { proxy: ModelAccessHost }): Promise<void> => {
  try {
    await proxy.start();
  } catch (error: unknown) {
    throw new Error(PROXY_START_FAILED, { cause: error });
  }
};

// Before maintenance and the first claim: without the mount, every agent would start, find no alive
// counter and be ended by its watchdog after a minute, with nothing that names the cause.
const checkMounts = async ({ ports, logger }: { ports: RunPorts; logger: Logger }) => {
  try {
    await ports.mountCheck.check();
  } catch (error: unknown) {
    logger.error({ code: errorCodeOf({ error }) }, 'mount check failed');
    throw new Error(MOUNT_CHECK_FAILED);
  }
};

// The error that ended the worker is the one to report; a stop failure behind it is only logged.
const stopProxyAfter = async ({ proxy, logger }: { proxy: ModelAccessHost; logger: Logger }) => {
  try {
    await proxy.stop();
  } catch (error: unknown) {
    logger.error({ code: errorCodeOf({ error }) }, 'model proxy did not stop');
  }
};

// Claims only the headless agent's runs, one at a time. The model proxy starts before the first
// claim and stops after the run in flight has closed its session and stored its usage; only the
// trace flush comes after it.
// Resolves after the run in flight has reached a final state and its last lease renewal, the
// sweeps, the proxy and the trace flush have settled: nothing here outlives the call, so the
// caller can close the database straight afterwards.
export const runHeadlessWorker = async ({
  db,
  ports,
  proxy,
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
  proxy: ModelAccessHost;
  agent: CodingAgent;
  workerId: string;
  owner: string;
  secrets: readonly string[];
  signal: AbortSignal;
  logger: Logger;
  intervals: HeadlessIntervals;
}): Promise<void> => {
  const workNext = async (): Promise<boolean> => {
    const claim = await workerManager.claimNextRun({
      db,
      workerId,
      agent,
      traceId: ports.tracing.newTraceId(),
    });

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

  const work = async (): Promise<void> => {
    await checkMounts({ ports, logger });

    const maintenance = startMaintenance({ db, ports, workerId, intervals, logger });

    try {
      await maintenance.ready;
      await runWorkerLoop({ workNext, pollIntervalMs: intervals.pollMs, signal, logger });
    } finally {
      await maintenance.stop();
    }
  };

  await startProxy({ proxy });

  // The traces flush after the proxy stops, so the last session's calls are in them. The flush is
  // bounded and never rejects, so a hanging Langfuse cannot hold the exit.
  try {
    await work();
  } catch (error: unknown) {
    await stopProxyAfter({ proxy, logger });
    await ports.tracing.shutdown();
    throw error;
  }

  try {
    await proxy.stop();
  } finally {
    await ports.tracing.shutdown();
  }
};
