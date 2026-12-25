import { mkdir, writeFile } from 'node:fs/promises';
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
const PATH = '.github/list';
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

describe('createGitAdapter readFileAtCommit', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('reads the committed file, not the working tree, and null where there is none', async () => {
    const dir = sandbox.workDir();

    await adapter.cloneBranch({ url: sandbox.remote(), branch: BASE_BRANCH, dir, token: TOKEN });

    const before = await adapter.headCommit({ dir });

    await mkdir(join(dir, '.github'), { recursive: true });
    await writeFile(join(dir, PATH), 'docker/\n');
    git({ cwd: dir, args: ['add', '-A'] });
    git({ cwd: dir, args: ['commit', '--quiet', '-m', 'list'] });

    const commit = await adapter.headCommit({ dir });

    await writeFile(join(dir, PATH), 'changed\n');

    expect(await adapter.readFileAtCommit({ dir, commit, path: PATH })).toBe('docker/\n');
    expect(await adapter.readFileAtCommit({ dir, commit: before, path: PATH })).toBeNull();
  });

  it('rejects a commit that is not there, so a failure never reads as "no file"', async () => {
    const dir = sandbox.workDir();

    await adapter.cloneBranch({ url: sandbox.remote(), branch: BASE_BRANCH, dir, token: TOKEN });

    await expect(
      adapter.readFileAtCommit({ dir, commit: 'f'.repeat(40), path: PATH }),
    ).rejects.toThrow('git ls-tree failed');
  });
});
