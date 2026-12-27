import { chmod, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

const SCRIPT_SOURCE = join(import.meta.dirname, 'fake-docker.cjs');
const EXECUTABLE_MODE = 0o755;

export type FakeDockerConfig = {
  output?: { stream?: 'stdout' | 'stderr'; text: string; repeat?: number }[];
  exitCode?: number;
  networkExitCode?: number;
  // What `docker network ls` prints.
  networkList?: string;
  // Stays up until `docker kill` is called, then exits 137, as a killed container does.
  hang?: boolean;
  // Stays up whatever is sent to it, so only SIGKILL ends it.
  ignoreKill?: boolean;
  // Names of environment variables whose values the fake records for the test to read.
  recordEnv?: string[];
  // Keeps what `docker run` was sent on stdin, read to its end.
  recordStdin?: boolean;
  // `docker run` exits 0 when the host file its `-v` maps the last argument to is non-empty, else 1.
  emulateMounts?: boolean;
};

export type FakeDockerCall = {
  command: string;
  args: string[];
  env: Record<string, string | null>;
};

const readIfPresent = async ({ path }: { path: string }): Promise<string | null> => {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
};

// A real executable in a temporary directory, so the adapter spawns it exactly as it would docker.
export const useFakeDocker = () => {
  let directory = '';

  const configure = ({ config }: { config: FakeDockerConfig }) =>
    writeFile(join(directory, 'config.json'), JSON.stringify(config));

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'fake-docker-'));
    await copyFile(SCRIPT_SOURCE, join(directory, 'docker'));
    await chmod(join(directory, 'docker'), EXECUTABLE_MODE);
    await configure({ config: {} });
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  return {
    binary: () => join(directory, 'docker'),
    directory: () => directory,
    configure,
    calls: async (): Promise<FakeDockerCall[]> => {
      const text = await readIfPresent({ path: join(directory, 'calls.jsonl') });

      return (text ?? '')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as FakeDockerCall);
    },
    stdin: () => readIfPresent({ path: join(directory, 'stdin') }),
    killedContainer: () => readIfPresent({ path: join(directory, 'killed') }),
  };
};
