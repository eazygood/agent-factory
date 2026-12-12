import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  AUTHOR,
  BASE_BRANCH,
  BINARY_BYTES,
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

const commitSubject = ({ dir }: { dir: string }) =>
  git({ cwd: dir, args: ['log', '-1', '--format=%s'] }).trim();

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

describe('createGitAdapter.applyAndCommit', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('commits the patch as the given author and committer, with the message', async () => {
    const patch = await sandbox.makePatch({
      edit: ({ dir }) => writeFile(join(dir, 'README.md'), 'HELLO\nworld\n'),
    });
    const dir = await clone();
    const before = await adapter.headCommit({ dir });

    const result = await adapter.applyAndCommit({
      dir,
      patch,
      message: 'AF-9: shout hello\n\nA body line.',
      author: AUTHOR,
    });

    expect(result).toBe('committed');
    expect(await adapter.headCommit({ dir })).not.toBe(before);
    expect(git({ cwd: dir, args: ['log', '-1', '--format=%an|%ae|%cn|%ce|%B'] }).trim()).toBe(
      `${AUTHOR.name}|${AUTHOR.email}|${AUTHOR.name}|${AUTHOR.email}|AF-9: shout hello\n\nA body line.`,
    );
    expect(await readFile(join(dir, 'README.md'), 'utf8')).toBe('HELLO\nworld\n');
    expect(git({ cwd: dir, args: ['status', '--porcelain'] })).toBe('');
  });

  it.each([
    [
      'a creation',
      ({ dir }: { dir: string }) => writeFile(join(dir, 'src-new.ts'), 'export {};\n'),
      'src-new.ts',
    ],
    ['a deletion', ({ dir }: { dir: string }) => rm(join(dir, 'docs/guide.md')), 'docs/guide.md'],
    [
      'a rename',
      ({ dir }: { dir: string }) => rename(join(dir, 'old/name.txt'), join(dir, 'old/renamed.txt')),
      'old/renamed.txt',
    ],
    [
      'a binary change',
      ({ dir }: { dir: string }) =>
        writeFile(join(dir, 'logo.bin'), Buffer.concat([BINARY_BYTES, BINARY_BYTES])),
      'logo.bin',
    ],
  ])('applies and commits %s', async (_name, edit, touched) => {
    const patch = await sandbox.makePatch({ edit });
    const dir = await clone();

    expect(
      await adapter.applyAndCommit({ dir, patch, message: 'AF-9: change', author: AUTHOR }),
    ).toBe('committed');
    expect(git({ cwd: dir, args: ['show', '--name-only', '--format=', 'HEAD'] })).toContain(
      touched,
    );
    expect(git({ cwd: dir, args: ['status', '--porcelain'] })).toBe('');
  });

  it('keeps binary content byte for byte', async () => {
    const changed = Buffer.concat([BINARY_BYTES, Buffer.from([7, 0, 9])]);
    const patch = await sandbox.makePatch({
      edit: ({ dir }) => writeFile(join(dir, 'logo.bin'), changed),
    });
    const dir = await clone();

    await adapter.applyAndCommit({ dir, patch, message: 'AF-9: binary', author: AUTHOR });

    expect((await readFile(join(dir, 'logo.bin'))).equals(changed)).toBe(true);
  });

  it.each([[''], ['   \n\t\n']])(
    'returns empty without committing for the patch %j',
    async (patch) => {
      const dir = await clone();
      const before = await adapter.headCommit({ dir });

      expect(
        await adapter.applyAndCommit({ dir, patch, message: 'AF-9: nothing', author: AUTHOR }),
      ).toBe('empty');
      expect(await adapter.headCommit({ dir })).toBe(before);
    },
  );

  it('returns empty when the patch applies but leaves the tree as it was', async () => {
    const section = (from: string, to: string) =>
      `diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1,2 +1,2 @@\n-${from}\n+${to}\n world\n`;
    const dir = await clone();
    const before = await adapter.headCommit({ dir });

    const result = await adapter.applyAndCommit({
      dir,
      patch: section('hello', 'HELLO') + section('HELLO', 'hello'),
      message: 'AF-9: nothing',
      author: AUTHOR,
    });

    expect(result).toBe('empty');
    expect(await adapter.headCommit({ dir })).toBe(before);
    expect(commitSubject({ dir })).toBe('seed');
  });

  it('throws a generic error for a patch that does not apply, never quoting git or the patch', async () => {
    const dir = await clone();
    const patch = `diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1,2 +1,2 @@\n-not there PATCH-TEXT\n+x\n world\n`;
    let thrown: unknown;

    try {
      await adapter.applyAndCommit({ dir, patch, message: 'AF-9: bad', author: AUTHOR });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('git apply failed: exit status 1');
    expect((thrown as Error).cause).toBeUndefined();
  });
});
