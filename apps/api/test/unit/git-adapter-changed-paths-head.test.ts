import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  BASE_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const CHECKED_OUT = 'HEAD';
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

const commitNewFile = async ({ dir, name }: { dir: string; name: string }) => {
  await writeFile(join(dir, name), `${name}\n`);
  git({ cwd: dir, args: ['add', '-A'] });
  git({ cwd: dir, args: ['commit', '--quiet', '-m', name] });

  return adapter.headCommit({ dir });
};

describe('createGitAdapter changedPaths head', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('compares the base with the given head, not with what is checked out', async () => {
    const dir = sandbox.workDir();

    await adapter.cloneBranch({ url: sandbox.remote(), branch: BASE_BRANCH, dir, token: TOKEN });

    const base = await adapter.headCommit({ dir });
    const firstChange = await commitNewFile({ dir, name: 'first.txt' });

    await commitNewFile({ dir, name: 'second.txt' });

    expect(await adapter.changedPaths({ dir, base, head: firstChange })).toEqual(['first.txt']);
    expect(await adapter.changedPaths({ dir, base, head: CHECKED_OUT })).toEqual([
      'first.txt',
      'second.txt',
    ]);
  });

  it.each([['-x'], ['--output=/tmp/x'], [''], ['a b'], ['HEAD;ls'], ['\nHEAD']])(
    'refuses the head %j before running git',
    async (head) => {
      const logging = await sandbox.loggingGit();
      const logged = createGitAdapter({ gitBinary: logging.binary });

      await expect(
        logged.changedPaths({ dir: sandbox.workDir(), base: CHECKED_OUT, head }),
      ).rejects.toThrow('The head revision is not valid');

      expect(await logging.calls()).toEqual([]);
    },
  );
});
