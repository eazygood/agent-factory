import {
  RUN_HEARTBEAT_INTERVAL_MS,
  RUN_LEASE_MS,
  RUN_LEASE_SWEEP_INTERVAL_MS,
  SIGINT_DEBOUNCE_MS,
  SIGINT_EXIT_CODE,
} from '../entities/run-constants.ts';
import { workerManager } from '../managers/index.ts';
import { runHeadlessWorker } from './headless-worker.ts';
import { createSigintHandler } from './sigint.ts';
import { runWorkerLoop } from './worker-loop.ts';
import { createWorkerRuntime } from './worker-runtime.ts';

const { config, db, agent, workerId, logger, headless } = createWorkerRuntime({
  env: process.env,
});
const controller = new AbortController();
const { signal } = controller;

// pnpm forwards the terminal's SIGINT as well as delivering its own, so one Ctrl-C reaches the
// worker twice within milliseconds. The debounce keeps that pair from counting as the second,
// deliberate Ctrl-C, which exits at once without waiting for the run.
const onSignal = createSigintHandler({
  onFirst: () => controller.abort(),
  onSecond: () => process.exit(SIGINT_EXIT_CODE),
  debounceMs: SIGINT_DEBOUNCE_MS,
  now: Date.now,
});

process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);

logger.info({ workerId }, `worker ${workerId} started`);

try {
  if (headless) {
    await runHeadlessWorker({
      db,
      ports: headless.ports,
      proxy: headless.proxy,
      agent,
      workerId,
      owner: headless.owner,
      secrets: headless.secrets,
      signal,
      logger,
      intervals: {
        heartbeatMs: RUN_HEARTBEAT_INTERVAL_MS,
        sweepMs: RUN_LEASE_SWEEP_INTERVAL_MS,
        pollMs: config.workerPollIntervalMs,
        leaseMs: RUN_LEASE_MS,
      },
    });
  } else {
    await runWorkerLoop({
      workNext: () => workerManager.workNextRun({ db, agent, workerId, logger }),
      pollIntervalMs: config.workerPollIntervalMs,
      signal,
      logger,
    });
  }
} finally {
  await db.destroy();
}

logger.info({ workerId }, `worker ${workerId} stopped`);
