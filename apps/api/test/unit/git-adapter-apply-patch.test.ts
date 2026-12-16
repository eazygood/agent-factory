import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  BASE_BRANCH,
  BINARY_BYTES,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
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

type Edit = (input: { dir: string }) => Promise<void>;

const shoutReadme: Edit = ({ dir }) => writeFile(join(dir, 'README.md'), 'HELLO\nworld\n');

const EDITS: Record<string, Edit> = {
  'a text change': shoutReadme,
  'a binary change': ({ dir }) =>
    writeFile(join(dir, 'logo.bin'), Buffer.from([...BINARY_BYTES, 7])),
  'a new file in a new directory': async ({ dir }) => {
    await mkdir(join(dir, 'src', 'deep'), { recursive: true });
    await writeFile(join(dir, 'src', 'deep', 'new.ts'), 'export {};\n');
  },
  'a deletion': ({ dir }) => rm(join(dir, 'docs', 'guide.md')),
  'a rename': ({ dir }) => rename(join(dir, 'old', 'name.txt'), join(dir, 'old', 'renamed.txt')),
};

// The tree real git builds when a control clone takes the same patch with `git apply --index`.
const treeFromControlClone = ({ patch }: { patch: string }) => {
  const controlPath = join(sandbox.root(), 'control');

  git({ cwd: sandbox.root(), args: ['clone', '--quiet', sandbox.remote(), controlPath] });
  git({ cwd: controlPath, args: ['apply', '--index', '--whitespace=nowarn', '-'], input: patch });

  return git({ cwd: controlPath, args: ['write-tree'] }).trim();
};

describe('createGitAdapter.applyPatch', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it.each([[''], ['  \n']])('returns the tree of HEAD for the empty patch %j', async (patch) => {
    const dir = await cloneMain();

    const tree = await adapter.applyPatch({ dir, patch });

    expect(tree).toBe(git({ cwd: dir, args: ['rev-parse', 'HEAD^{tree}'] }).trim());
  });

  it.each(Object.entries(EDITS))(
    'returns the tree git builds for %s, which differs from the tree of HEAD',
    async (_, edit) => {
      const dir = await cloneMain();
      const patch = await sandbox.makePatch({ edit });

      const tree = await adapter.applyPatch({ dir, patch });

      expect(tree).toBe(treeFromControlClone({ patch }));
      expect(tree).not.toBe(git({ cwd: dir, args: ['rev-parse', 'HEAD^{tree}'] }).trim());
    },
  );

  it('leaves the change staged and the tree in the object store, with HEAD unmoved', async () => {
    const dir = await cloneMain();
    const head = await adapter.headCommit({ dir });
    const patch = await sandbox.makePatch({ edit: shoutReadme });

    const tree = await adapter.applyPatch({ dir, patch });

    expect(git({ cwd: dir, args: ['diff', '--cached', '--name-only'] })).toBe('README.md\n');
    expect(git({ cwd: dir, args: ['cat-file', '-t', tree] }).trim()).toBe('tree');
    expect(await adapter.headCommit({ dir })).toBe(head);
  });

  it('returns the tree of HEAD when the patch applies but leaves the tree as it was', async () => {
    const section = (from: string, to: string) =>
      `diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1,2 +1,2 @@\n-${from}\n+${to}\n world\n`;
    const dir = await cloneMain();

    const tree = await adapter.applyPatch({
      dir,
      patch: section('hello', 'HELLO') + section('HELLO', 'hello'),
    });

    expect(tree).toBe(git({ cwd: dir, args: ['rev-parse', 'HEAD^{tree}'] }).trim());
  });

  it('rejects a patch that does not apply with a generic error, never quoting git or the patch', async () => {
    const dir = await cloneMain();
    const patch = [
      'diff --git a/nope.txt b/nope.txt',
      '--- a/nope.txt',
      '+++ b/nope.txt',
      '@@ -1 +1 @@',
      '-before PATCH-TEXT',
      '+after',
      '',
    ].join('\n');

    const thrown: unknown = await adapter
      .applyPatch({ dir, patch })
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('git apply failed: exit status 1');
    expect((thrown as Error).cause).toBeUndefined();
  });
});
