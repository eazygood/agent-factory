import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { GitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { AUTHOR, cloneMain, type GitSandbox } from './git-fixtures.ts';

// Clones the remote's base branch into the sandbox's work directory and builds three commits there
// from trees alone: `first` and `rival` both sit on the base commit and neither contains the other,
// `child` sits on `first`. No branch, HEAD or remote moves.
export const commitsInBaseClone = async ({
  adapter,
  sandbox,
}: {
  adapter: GitAdapter;
  sandbox: GitSandbox;
}) => {
  const dir = await cloneMain({ adapter, sandbox });

  const base = await adapter.headCommit({ dir });
  const baseTree = await adapter.treeOfCommit({ dir, commit: base });
  const patch = await sandbox.makePatch({
    edit: ({ dir: scratchDir }) => writeFile(join(scratchDir, 'README.md'), 'HELLO\nworld\n'),
  });
  const editedTree = await adapter.applyPatch({ dir, patch });
  const commit = ({
    tree,
    parents,
    message,
  }: {
    tree: string;
    parents: string[];
    message: string;
  }) => adapter.createCommitFromTree({ dir, tree, parents, message, author: AUTHOR });
  const first = await commit({ tree: editedTree, parents: [base], message: 'AF-9: first' });

  return {
    dir,
    base,
    first,
    child: await commit({ tree: editedTree, parents: [first], message: 'AF-9: child' }),
    rival: await commit({ tree: baseTree, parents: [base], message: 'AF-9: rival' }),
  };
};
