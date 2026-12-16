import { readFile } from 'node:fs/promises';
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
const FULL_SHA = /^[0-9a-f]{40}$/;
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

const clone = async ({ branch = BASE_BRANCH }: { branch?: string } = {}) => {
  await adapter.cloneBranch({
    url: sandbox.remote(),
    branch,
    dir: sandbox.workDir(),
    token: TOKEN,
  });

  return sandbox.workDir();
};

describe('createGitAdapter clone and branch', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('clones only the requested branch, checked out', async () => {
    const dir = await clone({ branch: OTHER_BRANCH });

    expect(git({ cwd: dir, args: ['rev-parse', '--abbrev-ref', 'HEAD'] }).trim()).toBe(
      OTHER_BRANCH,
    );
    expect(git({ cwd: dir, args: ['branch', '-r'] }).trim()).toBe(`origin/${OTHER_BRANCH}`);
    expect(await readFile(join(dir, 'README.md'), 'utf8')).toBe('hello\nworld\n');
  });

  it('returns the full sha of HEAD', async () => {
    const dir = await clone();

    const sha = await adapter.headCommit({ dir });

    expect(sha).toMatch(FULL_SHA);
    expect(sha).toBe(git({ cwd: dir, args: ['rev-parse', 'HEAD'] }).trim());
  });

  it('creates and checks out a new branch from HEAD', async () => {
    const dir = await clone();
    const before = await adapter.headCommit({ dir });

    await adapter.createBranch({ dir, branch: 'factory/af-9-change' });

    expect(git({ cwd: dir, args: ['rev-parse', '--abbrev-ref', 'HEAD'] }).trim()).toBe(
      'factory/af-9-change',
    );
    expect(await adapter.headCommit({ dir })).toBe(before);
  });
});
