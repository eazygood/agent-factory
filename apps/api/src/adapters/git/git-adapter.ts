import { GIT_LOCAL_TIMEOUT_MS, GIT_NETWORK_TIMEOUT_MS } from '../../entities/run-constants.ts';
import type { CallLimits, GitPort } from '../../entities/run-ports.ts';
import { exportPatchPaths } from './git-patch-paths.ts';
import { runGit, type GitRun } from './git-runner.ts';

const BASIC_AUTH_USER = 'x-access-token';
const REMOTE = 'origin';
const NUL = '\0';
// A name that cannot start with "-", "+" or ":", so it can never read as an option or a refspec.
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
// A sha or a ref, never something that starts with "-" and so reads as an option.
const BASE_REVISION = /^[0-9A-Za-z][0-9A-Za-z._/~^-]*$/;
// Visible ASCII only, so nothing in a token can end the header line it is put in.
const PLAIN_TOKEN = /^[\x21-\x7e]+$/;
const BRANCH_MESSAGE = 'The branch name is not valid';
const BASE_MESSAGE = 'The base revision is not valid';
const TOKEN_MESSAGE = 'The GitHub token is not a plain token';

export type GitAdapter = GitPort;

const assertBranch = ({ branch }: { branch: string }): void => {
  if (!BRANCH_NAME.test(branch)) {
    throw new Error(BRANCH_MESSAGE);
  }
};

const assertBase = ({ base }: { base: string }): void => {
  if (!BASE_REVISION.test(base)) {
    throw new Error(BASE_MESSAGE);
  }
};

// The header goes through git's environment config (git 2.31 or later), not a "-c" argument:
// argv is readable by every local user, a process's environment is not.
const authEnv = ({ token }: { token: string }): Record<string, string> => {
  if (!PLAIN_TOKEN.test(token)) {
    throw new Error(TOKEN_MESSAGE);
  }

  const credentials = Buffer.from(`${BASIC_AUTH_USER}:${token}`).toString('base64');

  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${credentials}`,
  };
};

// The caller's timeout wins; without one a call gets the default for its kind.
const networkLimits = ({ signal, timeoutMs }: CallLimits): CallLimits => ({
  signal,
  timeoutMs: timeoutMs ?? GIT_NETWORK_TIMEOUT_MS,
});
const localLimits = ({ signal, timeoutMs }: CallLimits): CallLimits => ({
  signal,
  timeoutMs: timeoutMs ?? GIT_LOCAL_TIMEOUT_MS,
});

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

      assertBase({ base: startPoint });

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
    changedPaths: async ({ dir, base, ...limits }) => {
      assertBase({ base });

      const output = await git({
        subcommand: 'diff',
        args: ['--name-only', '--no-renames', '--ignore-submodules=none', '-z', base, 'HEAD', '--'],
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
        args: ['--index', '--whitespace=nowarn', '-'],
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
        config: [`user.name=${author.name}`, `user.email=${author.email}`, 'commit.gpgsign=false'],
        args: ['--no-verify', '--message', message],
        cwd: dir,
        env: {
          GIT_AUTHOR_NAME: author.name,
          GIT_AUTHOR_EMAIL: author.email,
          GIT_COMMITTER_NAME: author.name,
          GIT_COMMITTER_EMAIL: author.email,
        },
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
  };
};
