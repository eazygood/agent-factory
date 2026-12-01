import { workNextRun } from '../managers/worker-manager.ts';
import { runWorkerLoop } from './worker-loop.ts';
import { createWorkerRuntime } from './worker-runtime.ts';

const { config, db, agent, workerId, logger } = createWorkerRuntime({ env: process.env });
const controller = new AbortController();

// Once, so a second signal falls through to Node's default and ends a shutdown that is
// taking too long.
const stop = () => controller.abort();

process.once('SIGINT', stop);
process.once('SIGTERM', stop);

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
