import { chmod, lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { MILLISECONDS_PER_DAY } from '../entities/run-constants.ts';
import type { WorkspacePort } from '../entities/run-ports.ts';

// The workspace holds checkouts of private repositories and a log that may keep fragments of
// agent output, so nobody but the worker's user may read it.
const WORKSPACE_DIRECTORY_MODE = 0o700;
// The control directory holds what the agent's container must reach, so it is not owner-only.
const CONTROL_DIRECTORY_MODE = 0o755;
const RUN_DIRECTORY = /^run-\d+$/;
const REPO_DIRECTORY = 'repo';
const PUBLISH_DIRECTORY = 'publish';
const CONTROL_DIRECTORY = 'control';
const LOG_FILE = 'run.log';
const MISSING_ENTRY = 'ENOENT';

const isMissing = ({ error }: { error: unknown }): boolean =>
  (error as NodeJS.ErrnoException).code === MISSING_ENTRY;

// An id that is not a positive safe integer never becomes part of a path, so "../x" or "NaN"
// cannot reach rm.
const assertRunId = ({ runId }: { runId: number }): void => {
  if (!Number.isSafeInteger(runId) || runId <= 0) {
    throw new Error('The run id must be a positive integer');
  }
};

const assertDays = ({ days }: { days: number }): void => {
  // Zero or less puts the cutoff at now or later and deletes every workspace, running ones too.
  if (!Number.isFinite(days) || days <= 0) {
    throw new Error('The retention must be a positive number of days');
  }
};

const removeTreeOnDisk = ({ path }: { path: string }): Promise<void> =>
  rm(path, { recursive: true, force: true });

export const createWorkspaceAdapter = ({
  rootDir,
  now = Date.now,
  removeTree = removeTreeOnDisk,
}: {
  rootDir: string;
  now?: () => number;
  removeTree?: (input: { path: string }) => Promise<void>;
}): WorkspacePort => {
  const runDirectory = ({ runId }: { runId: number }): string => {
    assertRunId({ runId });

    return join(rootDir, `run-${runId}`);
  };

  const isExpired = async ({ name, cutoffMs }: { name: string; cutoffMs: number }) => {
    // lstat, so a symlink named run-9 is never mistaken for a directory and followed.
    const stats = await lstat(join(rootDir, name)).catch((error: unknown) => {
      if (isMissing({ error })) {
        return null;
      }

      throw error;
    });

    return stats !== null && stats.isDirectory() && stats.mtimeMs < cutoffMs;
  };

  return {
    prepare: async ({ runId }) => {
      const dir = runDirectory({ runId });

      await mkdir(rootDir, { recursive: true, mode: WORKSPACE_DIRECTORY_MODE });
      await mkdir(dir, { recursive: true, mode: WORKSPACE_DIRECTORY_MODE });

      const controlPath = join(dir, CONTROL_DIRECTORY);

      await mkdir(controlPath, { recursive: true, mode: CONTROL_DIRECTORY_MODE });
      // mkdir's mode is cut by the umask; the mode must be exactly this.
      await chmod(controlPath, CONTROL_DIRECTORY_MODE);

      // The clone creates repo and publish; both are left absent so git sees an empty target.
      return {
        repoPath: join(dir, REPO_DIRECTORY),
        publishPath: join(dir, PUBLISH_DIRECTORY),
        logPath: join(dir, LOG_FILE),
        controlPath,
      };
    },
    remove: async ({ runId }) => {
      const dir = runDirectory({ runId });

      await removeTree({ path: join(dir, REPO_DIRECTORY) });
      await removeTree({ path: join(dir, PUBLISH_DIRECTORY) });
    },
    removeOlderThan: async ({ days }) => {
      assertDays({ days });

      const entries = await readdir(rootDir).catch((error: unknown) => {
        if (isMissing({ error })) {
          return [];
        }

        throw error;
      });
      const cutoffMs = now() - days * MILLISECONDS_PER_DAY;
      let removed = 0;

      // One directory that cannot be removed must not keep every later one on disk; the count
      // says how many went.
      for (const name of entries.filter((entry) => RUN_DIRECTORY.test(entry))) {
        if (!(await isExpired({ name, cutoffMs }))) {
          continue;
        }

        try {
          await removeTree({ path: join(rootDir, name) });
          removed += 1;
        } catch {
          continue;
        }
      }

      return removed;
    },
    removeForTicketRuns: async ({ runIds }) => {
      // Every id is checked before the first delete, so a bad one leaves nothing half-done.
      const directories = runIds.map((runId) => runDirectory({ runId }));

      for (const path of directories) {
        await removeTree({ path });
      }
    },
  };
};
