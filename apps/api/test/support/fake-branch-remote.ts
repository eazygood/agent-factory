import type { CommitAuthor, GitPort } from '../../src/entities/run-ports.ts';

export const TESTED_TREE = 'f00d'.repeat(10);
const OBJECT_ID_LENGTH = 40;

type StoredCommit = { tree: string; parents: string[]; message: string; author: CommitAuthor };

const FOREIGN_AUTHOR: CommitAuthor = { name: 'someone', email: 'someone@example.test' };

// One branch on a remote, with a commit graph behind it. A push is accepted only when it
// fast-forwards, as a push without force is, so a test cannot pass by overwriting the branch.
export const fakeBranchRemote = ({ patchTree = TESTED_TREE }: { patchTree?: string } = {}) => {
  const commits = new Map<string, StoredCommit>();
  const pushes: { commit: string; branch: string }[] = [];
  let tip: string | null = null;

  const store = ({ commit }: { commit: StoredCommit }): string => {
    const id = (commits.size + 1).toString(16).padStart(OBJECT_ID_LENGTH, 'c');

    commits.set(id, commit);

    return id;
  };

  const contains = ({ descendant, ancestor }: { descendant: string; ancestor: string }): boolean =>
    descendant === ancestor ||
    (commits.get(descendant)?.parents ?? []).some((parent) =>
      contains({ descendant: parent, ancestor }),
    );

  const push = ({ commit, branch }: { commit: string; branch: string }): Promise<void> => {
    if (tip !== null && !contains({ descendant: commit, ancestor: tip })) {
      return Promise.reject(new Error('rejected: non-fast-forward'));
    }

    pushes.push({ commit, branch });
    tip = commit;

    return Promise.resolve();
  };

  const git: Partial<GitPort> = {
    applyPatch: () => Promise.resolve(patchTree),
    fetchRemoteBranch: () => Promise.resolve(tip),
    createCommitFromTree: ({ tree, parents, message, author }) =>
      Promise.resolve(store({ commit: { tree, parents, message, author } })),
    treeOfCommit: ({ commit }) => {
      const stored = commits.get(commit);

      return stored ? Promise.resolve(stored.tree) : Promise.reject(new Error('unknown commit'));
    },
    pushCommit: push,
  };

  return {
    git,
    pushes,
    push,
    tip: () => tip,
    commit: (id: string) => commits.get(id),
    commitCount: () => commits.size,
    // A commit somebody else pushed: the tip moves without the factory recording anything.
    land: ({ parents, tree }: { parents: string[]; tree: string }): string => {
      const id = store({ commit: { tree, parents, message: 'by hand', author: FOREIGN_AUTHOR } });

      tip = id;

      return id;
    },
  };
};

export type FakeBranchRemote = ReturnType<typeof fakeBranchRemote>;
