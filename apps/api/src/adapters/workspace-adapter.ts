import { chmod, lstat, mkdir, readdir, rm } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { dirname, join } from 'node:path';

import { MILLISECONDS_PER_DAY } from '../entities/run-constants.ts';
import type { CheckoutKind, WorkspacePort } from '../entities/workspace-port.ts';

// The workspace holds checkouts of private repositories and a log that may keep fragments of
// agent output, so nobody but the worker's user may read it.
const WORKSPACE_DIRECTORY_MODE = 0o700;
// The control directory holds what the agent's container must reach, so it is not owner-only.
const CONTROL_DIRECTORY_MODE = 0o755;
const RUN_DIRECTORY = /^run-\d+$/;
const CLAIM_DIRECTORY = /^claim-\d+$/;
// A run directory from before claims held these beside its log; `remove` still cleans them.
const OLDER_LAYOUT_DIRECTORIES = ['repo', 'publish', 'control'];
const BASE_DIRECTORY = 'base';
const SESSION_DIRECTORY = 'session';
const CHECKS_DIRECTORY = 'checks';
const PUBLISH_DIRECTORY = 'publish';
const CONTROL_DIRECTORY = 'control';
const LOG_FILE = 'run.log';
const CHECKOUT_DIRECTORIES: Record<CheckoutKind, string> = {
  session: SESSION_DIRECTORY,
  check: CHECKS_DIRECTORY,
  publish: PUBLISH_DIRECTORY,
};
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

// Checked before any path is built, so "../x" or "NaN" cannot become a claim directory.
const assertClaimNumber = ({ claimNumber }: { claimNumber: number }): void => {
  if (!Number.isSafeInteger(claimNumber) || claimNumber <= 0) {
    throw new Error('The claim number must be a positive integer');
  }
};

const checkoutDirectory = ({ checkout }: { checkout: CheckoutKind }): string => {
  if (!Object.hasOwn(CHECKOUT_DIRECTORIES, checkout)) {
    throw new Error('The checkout must be session, check or publish');
  }

  return CHECKOUT_DIRECTORIES[checkout];
};

const assertDays = ({ days }: { days: number }): void => {
  // Zero or less puts the cutoff at now or later and deletes every workspace, running ones too.
  if (!Number.isFinite(days) || days <= 0) {
    throw new Error('The retention must be a positive number of days');
  }
};

const removeTreeOnDisk = ({ path }: { path: string }): Promise<void> =>
  rm(path, { recursive: true, force: true });

// lstat, so a symlink is never mistaken for a directory and followed.
const lstatIfPresent = ({ path }: { path: string }): Promise<Stats | null> =>
  lstat(path).catch((error: unknown) => {
    if (isMissing({ error })) {
      return null;
    }

    throw error;
  });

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

  const claimDirectory = ({
    runId,
    claimNumber,
  }: {
    runId: number;
    claimNumber: number;
  }): string => {
    assertClaimNumber({ claimNumber });

    return join(runDirectory({ runId }), `claim-${claimNumber}`);
  };

  const isExpired = async ({ name, cutoffMs }: { name: string; cutoffMs: number }) => {
    const stats = await lstatIfPresent({ path: join(rootDir, name) });

    return stats !== null && stats.isDirectory() && stats.mtimeMs < cutoffMs;
  };

  return {
    prepare: async ({ runId, claimNumber }) => {
      const claimDir = claimDirectory({ runId, claimNumber });

      await mkdir(rootDir, { recursive: true, mode: WORKSPACE_DIRECTORY_MODE });
      await mkdir(dirname(claimDir), { recursive: true, mode: WORKSPACE_DIRECTORY_MODE });
      await mkdir(claimDir, { recursive: true, mode: WORKSPACE_DIRECTORY_MODE });

      const controlPath = join(claimDir, CONTROL_DIRECTORY);

      await mkdir(controlPath, { recursive: true, mode: CONTROL_DIRECTORY_MODE });
      // mkdir's mode is cut by the umask; the mode must be exactly this.
      await chmod(controlPath, CONTROL_DIRECTORY_MODE);

      // base, session, checks and publish are left absent: a clone creates them, so git sees an
      // empty target.
      return {
        baseClonePath: join(claimDir, BASE_DIRECTORY),
        sessionCheckoutPath: join(claimDir, SESSION_DIRECTORY),
        checkCheckoutPath: join(claimDir, CHECKS_DIRECTORY),
        publishPath: join(claimDir, PUBLISH_DIRECTORY),
        controlPath,
        logPath: join(dirname(claimDir), LOG_FILE),
      };
    },
    resetCheckout: async ({ runId, claimNumber, checkout }) => {
      const path = join(claimDirectory({ runId, claimNumber }), checkoutDirectory({ checkout }));

      await removeTree({ path });
      // Not recursive: a claim that was never prepared must fail, not appear half-made.
      await mkdir(path, { mode: WORKSPACE_DIRECTORY_MODE });
    },
    remove: async ({ runId }) => {
      const dir = runDirectory({ runId });
      const stats = await lstatIfPresent({ path: dir });

      // A symlink named run-<id> is not a run directory, and its target is not ours to empty.
      if (stats === null || !stats.isDirectory()) {
        return;
      }

      // Only what the adapter makes goes, so a file someone left in the run directory stays.
      const entries = (await readdir(dir)).filter(
        (name) => CLAIM_DIRECTORY.test(name) || OLDER_LAYOUT_DIRECTORIES.includes(name),
      );

      for (const name of entries) {
        await removeTree({ path: join(dir, name) });
      }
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
