import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import type { Knex } from 'knex';
import { afterAll, beforeEach } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { HEADLESS_ENV } from './headless-env.ts';
import { startHeadlessRun } from './run-lease-fixtures.ts';

export const LOG_TEXT = 'cloned demo/async-utils\nclaude: edited src/map-limit.ts\ncheck failed\n';
export const SECRET_TEXT = 'contents of a file outside the workspaces\n';
export const PULL_REQUEST_URL = 'https://github.com/demo/async-utils/pull/7';

const LOG_FILE = 'run.log';
const run = promisify(execFile);

// A sandbox per suite: the workspaces directory the API is configured with, a sibling whose name
// starts with the same characters, and a directory outside both.
export const useWorkspaceSandbox = () => {
  const root = mkdtempSync(join(tmpdir(), 'run-log-route-'));
  const workspacesDir = join(root, 'workspaces');
  const evilSiblingDir = `${workspacesDir}-evil`;
  const outsideDir = join(root, 'outside');
  const directories = [workspacesDir, evilSiblingDir, outsideDir];

  // Emptied before every test, so a log one test wrote is never there for the next.
  beforeEach(async () => {
    await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
    await Promise.all(directories.map((dir) => mkdir(dir)));
  });

  afterAll(() => rm(root, { recursive: true, force: true }));

  const logIn = ({ base, runId = 1 }: { base: string; runId?: number }) =>
    join(base, `run-${runId}`, LOG_FILE);

  const writeLog = async ({ path, text = LOG_TEXT }: { path: string; text?: string }) => {
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, text);

    return path;
  };

  return {
    env: { ...process.env, ...HEADLESS_ENV, FACTORY_WORKSPACES_DIR: workspacesDir },
    workspacesDir,
    evilSiblingDir,
    outsideDir,
    logIn,
    writeLog,
    link: async ({ path, target }: { path: string; target: string }) => {
      await mkdir(join(path, '..'), { recursive: true });
      await symlink(target, path);

      return path;
    },
    fifo: async ({ path }: { path: string }) => {
      await mkdir(join(path, '..'), { recursive: true });
      await run('mkfifo', [path]);

      return path;
    },
  };
};

type RunColumns = {
  logPath?: string | null;
  workspacePath?: string | null;
  pullRequestUrl?: string | null;
  traceId?: string | null;
};

// A headless run as the worker leaves it: claimed, then given the paths and the pull request.
export const seedHeadlessRun = async ({
  db,
  logPath = null,
  workspacePath = null,
  pullRequestUrl = null,
  traceId = null,
}: RunColumns & { db: Knex }): Promise<{ ticketId: number; runId: number }> => {
  const { ticketId, runId } = await startHeadlessRun({ db });

  await db(DbTables.Runs).where({ id: runId }).update({
    log_path: logPath,
    workspace_path: workspacePath,
    pull_request_url: pullRequestUrl,
    trace_id: traceId,
  });

  return { ticketId, runId };
};
