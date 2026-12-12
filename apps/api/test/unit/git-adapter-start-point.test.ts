import { readFile, writeFile } from 'node:fs/promises';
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
const MISSING_COMMIT = '0'.repeat(40);
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

const revision = ({ cwd, name }: { cwd: string; name: string }) =>
  git({ cwd, args: ['rev-parse', name] }).trim();

// A commit on `branch` of the remote, made from a scratch clone, so a clone taken earlier does not
// have it.
const commitOnRemote = async ({ branch, label }: { branch: string; label: string }) => {
  const scratch = join(sandbox.root(), `commit-${label}`);

  git({
    cwd: sandbox.root(),
    args: ['clone', '--quiet', '--branch', branch, sandbox.remote(), scratch],
  });
  await writeFile(join(scratch, 'README.md'), `${label}\n`);
  git({ cwd: scratch, args: ['commit', '--quiet', '-am', label] });
  git({ cwd: scratch, args: ['push', '--quiet', 'origin', branch] });

  return revision({ cwd: scratch, name: 'HEAD' });
};

const cloneMain = async () => {
  await adapter.cloneBranch({
    url: sandbox.remote(),
    branch: BASE_BRANCH,
    dir: sandbox.workDir(),
    token: TOKEN,
  });

  return sandbox.workDir();
};

describe(
  'createGitAdapter.createBranch with a start point',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('cuts the branch at an older commit than the tip of the clone', async () => {
      const older = revision({ cwd: sandbox.remote(), name: BASE_BRANCH });

      await commitOnRemote({ branch: BASE_BRANCH, label: 'moved' });

      const dir = await cloneMain();
      const tip = await adapter.headCommit({ dir });

      expect(tip).not.toBe(older);

      await adapter.createBranch({ dir, branch: FACTORY_BRANCH, startPoint: older });

      expect(await adapter.headCommit({ dir })).toBe(older);
      expect(git({ cwd: dir, args: ['rev-parse', '--abbrev-ref', 'HEAD'] }).trim()).toBe(
        FACTORY_BRANCH,
      );
      expect(revision({ cwd: dir, name: BASE_BRANCH })).toBe(tip);
      expect(await readFile(join(dir, 'README.md'), 'utf8')).toBe('hello\nworld\n');
    });

    it('still branches from HEAD when no start point is given', async () => {
      const dir = await cloneMain();
      const before = await adapter.headCommit({ dir });

      await adapter.createBranch({ dir, branch: FACTORY_BRANCH });

      expect(await adapter.headCommit({ dir })).toBe(before);
    });

    it.each([['-bad'], ['--detach'], ['-f'], ['--orphan=x'], [''], ['two words'], ['a:b']])(
      'refuses the start point %j before running git',
      async (startPoint) => {
        const logging = await sandbox.loggingGit();
        const logged = createGitAdapter({ gitBinary: logging.binary });

        await expect(
          logged.createBranch({ dir: sandbox.workDir(), branch: FACTORY_BRANCH, startPoint }),
        ).rejects.toThrow('The base revision is not valid');

        expect(await logging.calls()).toEqual([]);
      },
    );

    it('refuses a commit that is not in the clone and creates no branch', async () => {
      const dir = await cloneMain();
      const before = await adapter.headCommit({ dir });
      // The clone follows one branch, so a commit that exists only on another one is not in it.
      const elsewhere = await commitOnRemote({ branch: OTHER_BRANCH, label: 'elsewhere' });

      for (const startPoint of [MISSING_COMMIT, elsewhere]) {
        await expect(
          adapter.createBranch({ dir, branch: FACTORY_BRANCH, startPoint }),
        ).rejects.toThrow('git checkout failed: exit status');
      }

      expect(await adapter.headCommit({ dir })).toBe(before);
      expect(git({ cwd: dir, args: ['branch', '--list', FACTORY_BRANCH] })).toBe('');
    });
  },
);
