import { execFile, spawn } from 'node:child_process';

import type {
  RunContainer,
  RunContainerInput,
  RunContainerResult,
} from '../../entities/container-runner.ts';
import { assertSafe, runArguments } from './docker-arguments.ts';
import { createLineSplitter } from '../line-splitter.ts';

const DOCKER_KILL_TIMEOUT_MS = 10_000;
const DOCKER_KILL_GRACE_MS = 10_000;

const superviseChild = ({
  dockerBinary,
  killGraceMs,
  input,
}: {
  dockerBinary: string;
  killGraceMs: number;
  input: RunContainerInput;
}): Promise<RunContainerResult> =>
  new Promise((resolve, reject) => {
    const { name, env, timeoutMs, signal, onLine } = input;
    const child = spawn(dockerBinary, runArguments(input), {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stopped = { timedOut: false, aborted: false };
    const stdout = createLineSplitter({ onLine: ({ line }) => onLine({ stream: 'stdout', line }) });
    const stderr = createLineSplitter({ onLine: ({ line }) => onLine({ stream: 'stderr', line }) });
    let settled = false;
    let killTimer: NodeJS.Timeout | undefined;

    const settle = ({ finish }: { finish: () => void }): void => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeoutTimer);
      clearTimeout(killTimer);
      signal.removeEventListener('abort', onAbort);
      finish();
    };

    const finishWith = ({ exitCode }: { exitCode: number | null }): void => {
      stdout.flush();
      stderr.flush();
      resolve({ exitCode, ...stopped });
    };

    const killContainer = (): void => {
      execFile(dockerBinary, ['kill', name], { timeout: DOCKER_KILL_TIMEOUT_MS }, () => undefined);
    };

    // docker kill first, so the container goes with the CLI; SIGKILL only if the CLI lingers.
    // The second kill catches a container that docker run created after the first one missed it.
    const stop = (): void => {
      if (settled || killTimer !== undefined) {
        return;
      }

      killContainer();
      killTimer = setTimeout(() => {
        killContainer();
        child.kill('SIGKILL');
        settle({ finish: () => finishWith({ exitCode: null }) });
      }, killGraceMs);
    };

    const onAbort = (): void => {
      stopped.aborted = true;
      stop();
    };

    const timeoutTimer = setTimeout(() => {
      stopped.timedOut = true;
      stop();
    }, timeoutMs);

    signal.addEventListener('abort', onAbort, { once: true });
    // A docker that exits without reading breaks the pipe; its exit code tells what happened.
    child.stdin.on('error', () => undefined);
    child.stdin.end(input.stdin);
    child.stdout.on('data', (chunk: Buffer) => {
      if (!settled) {
        stdout.push({ chunk });
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (!settled) {
        stderr.push({ chunk });
      }
    });
    // The message carries the binary and the error code only: the environment holds secrets.
    child.once('error', (error: NodeJS.ErrnoException) => {
      settle({
        finish: () =>
          reject(new Error(`Could not run ${dockerBinary}: ${error.code ?? 'spawn failed'}`)),
      });
    });
    child.once('close', (exitCode) => {
      settle({ finish: () => finishWith({ exitCode }) });
    });
  });

export const createRunContainer =
  ({
    dockerBinary = 'docker',
    killGraceMs = DOCKER_KILL_GRACE_MS,
  }: { dockerBinary?: string; killGraceMs?: number } = {}): RunContainer =>
  async (input) => {
    assertSafe(input);

    // Nothing to stop yet, so docker is not started at all.
    if (input.signal.aborted) {
      return { exitCode: null, timedOut: false, aborted: true };
    }

    return await superviseChild({ dockerBinary, killGraceMs, input });
  };
