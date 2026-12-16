import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

import { createWorkspaceAdapter } from '../../src/adapters/workspace-adapter.ts';
import { MILLISECONDS_PER_DAY } from '../../src/entities/run-constants.ts';

const MODE_MASK = 0o777;
export const PRIVATE_MODE = 0o700;
export const NOW_MS = Date.parse('2026-12-11T12:00:00Z');
export const SECOND_MS = 1000;
export const RUN_LOG = 'run.log';
export const CLAIM_SUBDIRECTORIES = ['base', 'session', 'checks', 'publish', 'control'];

export const exists = async ({ path }: { path: string }) =>
  stat(path).then(
    () => true,
    () => false,
  );

export const modeOf = async ({ path }: { path: string }) => (await stat(path)).mode & MODE_MASK;

export const daysMs = ({ days }: { days: number }) => days * MILLISECONDS_PER_DAY;

// A temp sandbox per test, holding a `workspaces` root that the adapter under test owns.
export const useWorkspaceFixture = () => {
  let sandbox = '';
  let rootDir = '';

  beforeEach(async () => {
    sandbox = await mkdtemp(join(tmpdir(), 'workspace-adapter-'));
    rootDir = join(sandbox, 'workspaces');
  });

  afterEach(async () => {
    await rm(sandbox, { recursive: true, force: true });
  });

  return {
    get sandbox() {
      return sandbox;
    },
    get rootDir() {
      return rootDir;
    },
    adapter: ({ removeTree }: { removeTree?: (input: { path: string }) => Promise<void> } = {}) =>
      createWorkspaceAdapter({ rootDir, now: () => NOW_MS, removeTree }),
    // A run directory holding a log and `claims` claim directories, each with its checkouts,
    // aged by `ageMs`.
    seedRun: async ({
      name,
      ageMs = 0,
      claims = 1,
    }: {
      name: string;
      ageMs?: number;
      claims?: number;
    }) => {
      const dir = join(rootDir, name);

      for (let claimNumber = 1; claimNumber <= claims; claimNumber += 1) {
        for (const directory of CLAIM_SUBDIRECTORIES) {
          await mkdir(join(dir, `claim-${claimNumber}`, directory), { recursive: true });
        }
      }

      await writeFile(join(dir, RUN_LOG), 'log\n');
      const aged = new Date(NOW_MS - ageMs);

      await utimes(dir, aged, aged);

      return dir;
    },
  };
};
