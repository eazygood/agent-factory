import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUN_WORKER_PATH = fileURLToPath(new URL('../../src/worker/run-worker.ts', import.meta.url));

export type SpawnedWorker = {
  child: ChildProcess;
  started: Promise<void>;
  exited: Promise<number | null>;
};

// Starts the real worker entry point so tests cover signals and the process exit code.
// `started` resolves on the visible start line, whether the logger prints plain text or JSON.
export const spawnWorker = ({
  workerId,
  env,
}: {
  workerId: string;
  env: NodeJS.ProcessEnv;
}): SpawnedWorker => {
  const child = spawn(process.execPath, [RUN_WORKER_PATH], {
    env: { ...process.env, WORKER_ID: workerId, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // WORKER_ID is a prefix: the worker adds a random suffix to it.
  const startedLine = new RegExp(`worker ${workerId}-[0-9a-f]+ started`);
  let output = '';

  const exited = new Promise<number | null>((resolve) => {
    child.once('close', (code) => resolve(code));
  });
  const started = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString();

      if (startedLine.test(output)) {
        resolve();
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.once('error', reject);
    void exited.then((code) => {
      reject(new Error(`worker ${workerId} exited with ${code} before starting:\n${output}`));
    });
  });

  return { child, started, exited };
};
