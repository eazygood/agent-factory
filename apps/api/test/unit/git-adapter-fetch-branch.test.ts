import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  BASE_BRANCH,
  OTHER_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const FACTORY_BRANCH = 'factory/af-9-change';
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

const cloneMain = async () => {
  await adapter.cloneBranch({
    url: sandbox.remote(),
    branch: BASE_BRANCH,
    dir: sandbox.workDir(),
    token: TOKEN,
  });

  return sandbox.workDir();
};

const hasObject = ({ dir, object }: { dir: string; object: string }) => {
  try {
    git({ cwd: dir, args: ['cat-file', '-e', object] });

    return true;
  } catch {
    return false;
  }
};

describe('createGitAdapter.fetchRemoteBranch', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('returns null for a branch the remote does not have', async () => {
    const dir = await cloneMain();

    expect(
      await adapter.fetchRemoteBranch({ dir, branch: FACTORY_BRANCH, token: TOKEN }),
    ).toBeNull();
  });

  it('returns the tip of a branch the remote has, and the tip is then present locally', async () => {
    const dir = await cloneMain();
    const remoteTip = await sandbox.commitOnRemote({ branch: OTHER_BRANCH, label: 'elsewhere' });

    expect(hasObject({ dir, object: remoteTip })).toBe(false);

    const tip = await adapter.fetchRemoteBranch({ dir, branch: OTHER_BRANCH, token: TOKEN });

    expect(tip).toBe(remoteTip);
    expect(hasObject({ dir, object: remoteTip })).toBe(true);
  });

  it('finds a branch with a slash in its name', async () => {
    const dir = await cloneMain();

    git({ cwd: dir, args: ['push', '--quiet', 'origin', `HEAD:refs/heads/${FACTORY_BRANCH}`] });

    expect(await adapter.fetchRemoteBranch({ dir, branch: FACTORY_BRANCH, token: TOKEN })).toBe(
      await adapter.headCommit({ dir }),
    );
  });

  it('does not mistake a branch whose name ends with the wanted ref for that branch', async () => {
    const dir = await cloneMain();

    git({
      cwd: dir,
      args: ['push', '--quiet', 'origin', `HEAD:refs/heads/refs/heads/${FACTORY_BRANCH}`],
    });

    expect(
      await adapter.fetchRemoteBranch({ dir, branch: FACTORY_BRANCH, token: TOKEN }),
    ).toBeNull();
  });

  it('rejects when the remote cannot be reached, instead of reporting a missing branch', async () => {
    const dir = await cloneMain();

    git({ cwd: dir, args: ['remote', 'set-url', 'origin', join(sandbox.root(), 'gone.git')] });

    await expect(
      adapter.fetchRemoteBranch({ dir, branch: OTHER_BRANCH, token: TOKEN }),
    ).rejects.toThrow(/^git ls-remote failed: exit status \d+$/);
  });

  it.each([['-x'], [':main'], ['+main'], ['']])(
    'refuses the branch %j before running git',
    async (branch) => {
      const logging = await sandbox.loggingGit();
      const logged = createGitAdapter({ gitBinary: logging.binary });

      await expect(
        logged.fetchRemoteBranch({ dir: sandbox.workDir(), branch, token: TOKEN }),
      ).rejects.toThrow('The branch name is not valid');

      expect(await logging.calls()).toEqual([]);
    },
  );
});
