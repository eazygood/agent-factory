import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { OTHER_BRANCH, cloneMain, git, useGitSandbox } from './git-fixtures.ts';

export const adapter = createGitAdapter();

export type Edit = (input: { dir: string }) => Promise<unknown>;

export const write =
  (path: string, content: string | Buffer): Edit =>
  ({ dir }) =>
    writeFile(join(dir, path), content);
export const remove =
  (path: string): Edit =>
  ({ dir }) =>
    rm(join(dir, path));
export const move =
  (from: string, to: string): Edit =>
  ({ dir }) =>
    Promise.resolve(git({ cwd: dir, args: ['mv', from, to] }));

export const commitAll = async ({ dir, edit }: { dir: string; edit: Edit }) => {
  await edit({ dir });
  git({ cwd: dir, args: ['add', '-A'] });
  git({ cwd: dir, args: ['commit', '--quiet', '-m', 'edit'] });

  return git({ cwd: dir, args: ['rev-parse', 'HEAD'] }).trim();
};

export const chain =
  (...edits: Edit[]): Edit =>
  async (input) => {
    for (const edit of edits) {
      await edit(input);
    }
  };

type Sides = { ours: Edit; theirs: Edit; seed?: Edit };

// Call inside a test file: the sandbox registers its own hooks.
export const useMerges = () => {
  const sandbox = useGitSandbox();

  // Two commits that each edit the seed commit, or `seed` on top of it, their own way.
  const diverge = async ({ ours, theirs, seed }: Sides) => {
    const dir = await cloneMain({ adapter, sandbox });
    const base = seed ? await commitAll({ dir, edit: seed }) : await adapter.headCommit({ dir });
    const theirCommit = await commitAll({ dir, edit: theirs });

    git({ cwd: dir, args: ['checkout', '--quiet', '-b', OTHER_BRANCH, base] });

    return { dir, ours: await commitAll({ dir, edit: ours }), theirs: theirCommit };
  };

  const mergeOf = async (sides: Sides) => adapter.mergeCommits(await diverge(sides));

  return { sandbox, diverge, mergeOf };
};
