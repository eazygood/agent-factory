import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  AUTHOR,
  BASE_BRANCH,
  OTHER_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const COMMIT_MESSAGE = 'AF-9: merge elsewhere into the branch';
const NOT_AN_OBJECT_ID = ['--amend', '', 'main', 'HEAD', 'abc123'];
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

// A commit whose tree is HEAD of `dir` plus an edit of the README.
const commitReadmeEdit = async ({ dir, parents }: { dir: string; parents: string[] }) => {
  const patch = await sandbox.makePatch({
    edit: ({ dir: scratchDir }) => writeFile(join(scratchDir, 'README.md'), 'HELLO\nworld\n'),
  });
  const tree = await adapter.applyPatch({ dir, patch });
  const commit = await adapter.createCommitFromTree({
    dir,
    tree,
    parents,
    message: COMMIT_MESSAGE,
    author: AUTHOR,
  });

  return { tree, commit };
};

describe('createGitAdapter.createCommitFromTree', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  const mergeTwoParents = async () => {
    const dir = await cloneMain();
    const firstParent = await adapter.headCommit({ dir });
    const remoteTip = await sandbox.commitOnRemote({ branch: OTHER_BRANCH, label: 'elsewhere' });
    const secondParent = await adapter.fetchRemoteBranch({
      dir,
      branch: OTHER_BRANCH,
      token: TOKEN,
    });

    if (secondParent !== remoteTip) {
      throw new Error('the fetched tip is not the tip the remote got');
    }

    const { tree, commit } = await commitReadmeEdit({ dir, parents: [firstParent, secondParent] });

    return { dir, firstParent, secondParent, tree, commit };
  };

  it('makes a commit with the given tree and exactly the two given parents, in order', async () => {
    const { dir, firstParent, secondParent, tree, commit } = await mergeTwoParents();

    expect(git({ cwd: dir, args: ['rev-parse', `${commit}^{tree}`] }).trim()).toBe(tree);
    expect(git({ cwd: dir, args: ['rev-list', '--parents', '-n', '1', commit] }).trim()).toBe(
      `${commit} ${firstParent} ${secondParent}`,
    );
  });

  it('credits the given author and committer and the given message', async () => {
    const { dir, commit } = await mergeTwoParents();

    expect(
      git({ cwd: dir, args: ['log', '-1', '--format=%an|%ae|%cn|%ce|%s', commit] }).trim(),
    ).toBe(`${AUTHOR.name}|${AUTHOR.email}|${AUTHOR.name}|${AUTHOR.email}|${COMMIT_MESSAGE}`);
  });

  it('moves no branch, HEAD or index, so the checkout is as the caller left it', async () => {
    const { dir, firstParent } = await mergeTwoParents();

    expect(await adapter.headCommit({ dir })).toBe(firstParent);
    expect(git({ cwd: dir, args: ['rev-parse', BASE_BRANCH] }).trim()).toBe(firstParent);
    expect(git({ cwd: dir, args: ['diff', '--cached', '--name-only'] })).toBe('README.md\n');
  });

  it('makes a commit with one parent', async () => {
    const dir = await cloneMain();
    const parent = await adapter.headCommit({ dir });
    const tree = await adapter.treeOfCommit({ dir, commit: parent });

    const commit = await adapter.createCommitFromTree({
      dir,
      tree,
      parents: [parent],
      message: 'AF-9: same tree',
      author: AUTHOR,
    });

    expect(git({ cwd: dir, args: ['rev-list', '--parents', '-n', '1', commit] }).trim()).toBe(
      `${commit} ${parent}`,
    );
  });

  it('keeps a message that starts with "-" as the message', async () => {
    const dir = await cloneMain();
    const parent = await adapter.headCommit({ dir });
    const tree = await adapter.treeOfCommit({ dir, commit: parent });

    const commit = await adapter.createCommitFromTree({
      dir,
      tree,
      parents: [parent],
      message: '--amend',
      author: AUTHOR,
    });

    expect(git({ cwd: dir, args: ['log', '-1', '--format=%s', commit] }).trim()).toBe('--amend');
  });

  it.each(NOT_AN_OBJECT_ID.map((id) => [id]))(
    'refuses %j as the tree or a parent before running git',
    async (id) => {
      const logging = await sandbox.loggingGit();
      const logged = createGitAdapter({ gitBinary: logging.binary });
      const input = { dir: sandbox.workDir(), message: 'AF-9: x', author: AUTHOR };
      const validId = 'a'.repeat(40);

      await expect(
        logged.createCommitFromTree({ ...input, tree: id, parents: [validId] }),
      ).rejects.toThrow('The object id is not valid');
      await expect(
        logged.createCommitFromTree({ ...input, tree: validId, parents: [validId, id] }),
      ).rejects.toThrow('The object id is not valid');

      expect(await logging.calls()).toEqual([]);
    },
  );
});

describe('createGitAdapter.treeOfCommit', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('returns the tree the commit was made from', async () => {
    const dir = await cloneMain();
    const { tree, commit } = await commitReadmeEdit({
      dir,
      parents: [await adapter.headCommit({ dir })],
    });

    expect(await adapter.treeOfCommit({ dir, commit })).toBe(tree);
  });

  it('returns the tree of HEAD for the commit HEAD points at', async () => {
    const dir = await cloneMain();
    const head = await adapter.headCommit({ dir });

    expect(await adapter.treeOfCommit({ dir, commit: head })).toBe(
      git({ cwd: dir, args: ['rev-parse', 'HEAD^{tree}'] }).trim(),
    );
  });

  it.each(NOT_AN_OBJECT_ID.map((id) => [id]))(
    'refuses the commit %j before running git',
    async (commit) => {
      const logging = await sandbox.loggingGit();
      const logged = createGitAdapter({ gitBinary: logging.binary });

      await expect(logged.treeOfCommit({ dir: sandbox.workDir(), commit })).rejects.toThrow(
        'The object id is not valid',
      );

      expect(await logging.calls()).toEqual([]);
    },
  );
});
