import type { GitPort } from '../../entities/run-ports.ts';
import {
  APPLY_TO_INDEX_ARGS,
  REMOTE,
  assertBranch,
  assertRevision,
  authEnv,
  commitIdentity,
  localLimits,
  networkLimits,
} from './git-call-inputs.ts';
import { createCheckoutOperations } from './git-checkout-operations.ts';
import { exportPatchPaths } from './git-patch-paths.ts';
import { createRemoteOperations } from './git-remote-operations.ts';
import { runGit, type GitRun } from './git-runner.ts';

const NUL = '\0';

export type GitAdapter = GitPort;

export const createGitAdapter = ({
  gitBinary = 'git',
}: { gitBinary?: string } = {}): GitAdapter => {
  const git = (run: GitRun): Promise<string> => runGit({ gitBinary, ...run });

  return {
    cloneBranch: async ({ url, branch, dir, token, ...limits }) => {
      assertBranch({ branch });

      await git({
        subcommand: 'clone',
        env: authEnv({ token }),
        args: ['--branch', branch, '--single-branch', '--', url, dir],
        ...networkLimits(limits),
      });
    },
    createBranch: async ({ dir, branch, startPoint, ...limits }) => {
      assertBranch({ branch });

      if (startPoint === undefined) {
        await git({
          subcommand: 'checkout',
          args: ['-b', branch],
          cwd: dir,
          ...localLimits(limits),
        });
        return;
      }

      assertRevision({ revision: startPoint, role: 'base' });

      // git refuses a start point that is not a commit in this clone, and then creates nothing.
      await git({
        subcommand: 'checkout',
        args: ['-b', branch, startPoint],
        cwd: dir,
        ...localLimits(limits),
      });
    },
    exportPatchPaths,
    // Read from the committed result, not from the patch text, so it holds whatever the patch
    // header said: a rename is a deletion plus an addition and every name comes back raw.
    changedPaths: async ({ dir, base, head, ...limits }) => {
      assertRevision({ revision: base, role: 'base' });
      assertRevision({ revision: head, role: 'head' });

      const output = await git({
        subcommand: 'diff',
        args: ['--name-only', '--no-renames', '--ignore-submodules=none', '-z', base, head, '--'],
        cwd: dir,
        ...localLimits(limits),
      });
      const names = output.split(NUL);

      names.pop();

      return names;
    },
    applyAndCommit: async ({ dir, patch, message, author, ...limits }) => {
      if (patch.trim() === '') {
        return 'empty';
      }

      const local = localLimits(limits);

      await git({
        subcommand: 'apply',
        args: APPLY_TO_INDEX_ARGS,
        cwd: dir,
        input: patch,
        ...local,
      });

      const staged = await git({
        subcommand: 'diff',
        args: ['--cached', '--name-only'],
        cwd: dir,
        ...local,
      });

      if (staged.trim() === '') {
        return 'empty';
      }

      await git({
        subcommand: 'commit',
        ...commitIdentity({ author }),
        args: ['--no-verify', '--message', message],
        cwd: dir,
        ...local,
      });

      return 'committed';
    },
    pushBranch: async ({ dir, branch, token, ...limits }) => {
      assertBranch({ branch });

      await git({
        subcommand: 'push',
        env: authEnv({ token }),
        args: [REMOTE, `refs/heads/${branch}:refs/heads/${branch}`],
        cwd: dir,
        ...networkLimits(limits),
      });
    },
    headCommit: async ({ dir, ...limits }) => {
      const sha = await git({
        subcommand: 'rev-parse',
        args: ['HEAD'],
        cwd: dir,
        ...localLimits(limits),
      });

      return sha.trim();
    },
    ...createCheckoutOperations({ git }),
    ...createRemoteOperations({ git }),
  };
};
