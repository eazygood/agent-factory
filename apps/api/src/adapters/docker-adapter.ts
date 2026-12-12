import { execFile, spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';

import type {
  RunContainer,
  RunContainerInput,
  RunContainerResult,
} from '../entities/container-runner.ts';
import { createLineSplitter } from './line-splitter.ts';

const CONTAINER_USER = '1000:1000';
const CONTAINER_NETWORK = 'bridge';
const CONTAINER_WORKSPACE = '/workspace';
const DOCKER_KILL_TIMEOUT_MS = 10_000;
const DOCKER_KILL_GRACE_MS = 10_000;

// ":" would add a second mount option and a line break would end the argument early.
const UNSAFE_MOUNT_PATH = /[:\r\n\0]/;
// The names docker itself accepts; one that starts with "-" would read as a flag to docker kill.
const CONTAINER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
// No "=": a name like KEY=value would put the value into argv.
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const assertSafe = ({
  name,
  workspacePath,
  env,
}: Pick<RunContainerInput, 'name' | 'workspacePath' | 'env'>): void => {
  if (!CONTAINER_NAME.test(name)) {
    throw new Error('The container name is not a valid docker container name');
  }

  if (!isAbsolute(workspacePath) || UNSAFE_MOUNT_PATH.test(workspacePath)) {
    throw new Error('The workspace path must be absolute, with no ":" and no line break');
  }

  // The offending name is not quoted: a caller could have swapped a value into it.
  if (!Object.keys(env).every((envName) => ENV_NAME.test(envName))) {
    throw new Error('An environment variable name is not a plain identifier');
  }
};

const runArguments = ({
  name,
  image,
  workspacePath,
  env,
  command,
}: Pick<RunContainerInput, 'name' | 'image' | 'workspacePath' | 'env' | 'command'>): string[] => [
  'run',
  '--rm',
  '--name',
  name,
  '--user',
  CONTAINER_USER,
  '--network',
  CONTAINER_NETWORK,
  '-v',
  `${workspacePath}:${CONTAINER_WORKSPACE}`,
  '-w',
  CONTAINER_WORKSPACE,
  // Name only: docker reads the value from its own environment, which is where it is passed.
  ...Object.keys(env).flatMap((envName) => ['--env', envName]),
  image,
  ...command,
];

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
      stdio: ['ignore', 'pipe', 'pipe'],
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
