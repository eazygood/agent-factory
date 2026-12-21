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
import { API_TOKEN_ENV, TEST_API_TOKEN } from './api-token.ts';
import {
  CONFIG_REPO,
  readStoredBudgets,
  readStoredConfig,
  seedConfigRepo,
} from './repo-config-fixtures.ts';

export const FULL_NAME = `${CONFIG_REPO.owner}/${CONFIG_REPO.name}`;
export const UNUSED_PORT = 1;
// What the CLI prints for a repo that never set a cap or a budget.
export const DEFAULT_BUDGET_LINES = [
  'Run cap: $2.00 (default)',
  'Monthly budget: $25.00 (default)',
];

const CLI_PATH = fileURLToPath(new URL('../../src/cli/configure-repo.ts', import.meta.url));
const execProcess = promisify(execFile);

// A listening API with one connected repo per test, and the CLI to drive against it.
export const useConfigureRepoCli = () => {
  const { app } = useApiApp({ env: API_TOKEN_ENV });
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

  // A null token leaves FACTORY_API_TOKEN unset for the CLI; undefined sends the valid default.
  const apiEnv = ({
    apiPort = port,
    apiToken = TEST_API_TOKEN,
  }: { apiPort?: number; apiToken?: string | null } = {}) => ({
    API_HOST: '127.0.0.1',
    API_PORT: String(apiPort),
    ...(apiToken !== null && { FACTORY_API_TOKEN: apiToken }),
  });

  return {
    app,
    stored: () => readStoredConfig({ db: app().db, repoId }),
    storedBudgets: () => readStoredBudgets({ db: app().db, repoId }),
    directory: () => directory,
    run: async ({
      argv,
      apiPort,
      apiToken,
    }: {
      argv: string[];
      apiPort?: number;
      apiToken?: string | null;
    }) => {
      const log: string[] = [];
      const error: string[] = [];
      const exitCode = await runConfigureRepo({
        argv,
        env: apiEnv({ apiPort, apiToken }),
        output: { log: (line) => log.push(line), error: (line) => error.push(line) },
      });

      return { exitCode, log, error };
    },
    // The real entry point, so a test covers the exit code and what reaches stdout and stderr.
    exec: ({ argv, apiToken }: { argv: string[]; apiToken?: string | null }) =>
      execProcess(process.execPath, [CLI_PATH, ...argv], {
        env: { ...process.env, FACTORY_API_TOKEN: undefined, ...apiEnv({ apiToken }) },
      }),
    writeChecksFile: async ({ content }: { content: string }) => {
      const path = join(directory, 'checks.json');

      await writeFile(path, content);

      return path;
    },
  };
};
