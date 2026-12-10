import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, beforeEach } from 'vitest';

import { runConfigureRepo } from '../../src/cli/configure-repo.ts';
import { useApiApp } from './api-app.ts';
import { CONFIG_REPO, readStoredConfig, seedConfigRepo } from './repo-config-fixtures.ts';

export const FULL_NAME = `${CONFIG_REPO.owner}/${CONFIG_REPO.name}`;
export const UNUSED_PORT = 1;

const CLI_PATH = fileURLToPath(new URL('../../src/cli/configure-repo.ts', import.meta.url));
const execProcess = promisify(execFile);

// A listening API with one connected repo per test, and the CLI to drive against it.
export const useConfigureRepoCli = () => {
  const { app } = useApiApp();
  let port: number;
  let directory: string;
  let repoId: number;

  beforeAll(async () => {
    await app().listen({ host: '127.0.0.1', port: 0 });
    port = (app().server.address() as AddressInfo).port;
    directory = await mkdtemp(join(tmpdir(), 'configure-repo-'));
  });

  afterAll(() => rm(directory, { recursive: true, force: true }));

  beforeEach(async () => {
    repoId = (await seedConfigRepo({ db: app().db })).id;
  });

  const apiEnv = ({ apiPort = port }: { apiPort?: number } = {}) => ({
    API_HOST: '127.0.0.1',
    API_PORT: String(apiPort),
  });

  return {
    app,
    stored: () => readStoredConfig({ db: app().db, repoId }),
    directory: () => directory,
    run: async ({ argv, apiPort }: { argv: string[]; apiPort?: number }) => {
      const log: string[] = [];
      const error: string[] = [];
      const exitCode = await runConfigureRepo({
        argv,
        env: apiEnv({ apiPort }),
        output: { log: (line) => log.push(line), error: (line) => error.push(line) },
      });

      return { exitCode, log, error };
    },
    // The real entry point, so a test covers the exit code and what reaches stdout and stderr.
    exec: ({ argv }: { argv: string[] }) =>
      execProcess(process.execPath, [CLI_PATH, ...argv], { env: { ...process.env, ...apiEnv() } }),
    writeChecksFile: async ({ content }: { content: string }) => {
      const path = join(directory, 'checks.json');

      await writeFile(path, content);

      return path;
    },
  };
};
