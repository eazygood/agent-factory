import { workNextRun } from '../managers/worker-manager.ts';
import { runWorkerLoop } from './worker-loop.ts';
import { createWorkerRuntime } from './worker-runtime.ts';

const { config, db, agent, workerId, logger } = createWorkerRuntime({ env: process.env });
const controller = new AbortController();

// `on`, not `once`: pnpm forwards the terminal's SIGINT, so Ctrl-C arrives twice, and an
// unhandled second one would kill the worker before it logs `stopped`. abort() is idempotent.
const stop = () => controller.abort();

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

logger.info({ workerId }, `worker ${workerId} started`);

try {
  await runWorkerLoop({
    workNext: () => workNextRun({ db, agent, workerId, logger }),
    pollIntervalMs: config.workerPollIntervalMs,
    signal: controller.signal,
    logger,
  });
} finally {
  await db.destroy();
}

logger.info({ workerId }, `worker ${workerId} stopped`);
