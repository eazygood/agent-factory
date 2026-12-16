import type { GitAdapter } from '../../src/adapters/git/git-adapter.ts';
import type { CallLimits } from '../../src/entities/run-ports.ts';

export const TOKEN = 'ghs_gitTokenValue123';
export const AUTHOR = { name: 'factory-bot[bot]', email: '1+factory-bot[bot]@example.test' };
const BASE = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const TREE = 'f0e1d2c3b4a5968778695a4b3c2d1e0f12345678';
const PATCH = 'diff --git a/x b/x\n';

// One call per adapter method that runs git, each with the same limits: a test loops over them
// to show that none of them drops the signal or the timeout.
export const gitCalls = ({ dir }: { dir: string }) => ({
  cloneBranch: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.cloneBranch({
      url: 'https://example.test/owner/repo.git',
      branch: 'main',
      dir: `${dir}/clone`,
      token: TOKEN,
      ...limits,
    }),
  createBranch: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.createBranch({ dir, branch: 'factory/af-9', startPoint: BASE, ...limits }),
  createBranchFromHead: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.createBranch({ dir, branch: 'factory/af-9', ...limits }),
  headCommit: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.headCommit({ dir, ...limits }),
  changedPaths: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.changedPaths({ dir, base: BASE, head: 'HEAD', ...limits }),
  applyAndCommit: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.applyAndCommit({ dir, patch: PATCH, message: 'AF-9: x', author: AUTHOR, ...limits }),
  pushBranch: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.pushBranch({ dir, branch: 'factory/af-9', token: TOKEN, ...limits }),
  // A stub git clones nothing, so the checkout that follows has to run in a directory that exists.
  cloneLocal: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.cloneLocal({ sourceDir: `${dir}/base`, dir, commit: BASE, ...limits }),
  applyPatch: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.applyPatch({ dir, patch: PATCH, ...limits }),
  fetchRemoteBranch: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.fetchRemoteBranch({ dir, branch: 'factory/af-9', token: TOKEN, ...limits }),
  createCommitFromTree: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.createCommitFromTree({
      dir,
      tree: TREE,
      parents: [BASE, TREE],
      message: 'AF-9: x',
      author: AUTHOR,
      ...limits,
    }),
  treeOfCommit: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.treeOfCommit({ dir, commit: BASE, ...limits }),
  pushCommit: ({ adapter, limits }: { adapter: GitAdapter; limits: CallLimits }) =>
    adapter.pushCommit({ dir, commit: BASE, branch: 'factory/af-9', token: TOKEN, ...limits }),
});

export const GIT_CALL_NAMES = [
  'cloneBranch',
  'createBranch',
  'createBranchFromHead',
  'headCommit',
  'changedPaths',
  'applyAndCommit',
  'pushBranch',
  'cloneLocal',
  'applyPatch',
  'fetchRemoteBranch',
  'createCommitFromTree',
  'treeOfCommit',
  'pushCommit',
] as const;
