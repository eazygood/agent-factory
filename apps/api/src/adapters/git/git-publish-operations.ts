import type { CallLimits, GitPort } from '../../entities/run-ports.ts';
import {
  REMOTE,
  assertBranch,
  assertObjectId,
  authEnv,
  commitIdentity,
  localLimits,
  networkLimits,
} from './git-call-inputs.ts';
import type { GitRun } from './git-runner.ts';

export const APPLY_TO_INDEX_ARGS = ['--index', '--whitespace=nowarn', '-'];
const TREE_OF_HEAD = 'HEAD^{tree}';
const LAST_FETCHED_TIP = 'FETCH_HEAD';
const LISTING_LINE_SEPARATOR = '\n';
const LISTING_FIELD_SEPARATOR = '\t';

type RunGit = (run: GitRun) => Promise<string>;

type PublishOperations = Pick<
  GitPort,
  | 'cloneLocal'
  | 'applyPatch'
  | 'fetchRemoteBranch'
  | 'createCommitFromTree'
  | 'treeOfCommit'
  | 'pushCommit'
>;

const branchRef = ({ branch }: { branch: string }): string => `refs/heads/${branch}`;

// `ls-remote` matches a pattern against the end of a ref name too, so the exact ref is looked for.
const isBranchListed = ({ listing, branch }: { listing: string; branch: string }): boolean =>
  listing
    .split(LISTING_LINE_SEPARATOR)
    .some((line) => line.split(LISTING_FIELD_SEPARATOR)[1] === branchRef({ branch }));

const resolveObjectId = async ({
  git,
  dir,
  revision,
  limits,
}: {
  git: RunGit;
  dir: string;
  revision: string;
  limits: CallLimits;
}): Promise<string> => {
  const tree = await git({
    subcommand: 'rev-parse',
    args: ['--verify', revision],
    cwd: dir,
    ...localLimits(limits),
  });

  return tree.trim();
};

export const createPublishOperations = ({ git }: { git: RunGit }): PublishOperations => ({
  cloneLocal: async ({ sourceDir, dir, commit, ...limits }) => {
    assertObjectId({ objectId: commit });

    const local = localLimits(limits);

    // Copied rather than hardlinked, so nothing written into the checkout can reach the source.
    await git({
      subcommand: 'clone',
      args: ['--no-hardlinks', '--no-checkout', '--', sourceDir, dir],
      ...local,
    });
    await git({ subcommand: 'checkout', args: ['--detach', commit, '--'], cwd: dir, ...local });
  },
  applyPatch: async ({ dir, patch, ...limits }) => {
    if (patch.trim() === '') {
      return resolveObjectId({ git, dir, revision: TREE_OF_HEAD, limits });
    }

    const local = localLimits(limits);

    await git({ subcommand: 'apply', args: APPLY_TO_INDEX_ARGS, cwd: dir, input: patch, ...local });

    return (await git({ subcommand: 'write-tree', cwd: dir, ...local })).trim();
  },
  // A branch the remote lacks is null; a remote that cannot be asked is an error, never null.
  fetchRemoteBranch: async ({ dir, branch, token, ...limits }) => {
    assertBranch({ branch });

    const network = { env: authEnv({ token }), cwd: dir, ...networkLimits(limits) };
    const listing = await git({
      subcommand: 'ls-remote',
      args: [REMOTE, branchRef({ branch })],
      ...network,
    });

    if (!isBranchListed({ listing, branch })) {
      return null;
    }

    await git({
      subcommand: 'fetch',
      args: ['--no-tags', '--no-recurse-submodules', REMOTE, branchRef({ branch })],
      ...network,
    });

    // FETCH_HEAD, not the listed tip: the branch may have moved between the two calls.
    return resolveObjectId({ git, dir, revision: LAST_FETCHED_TIP, limits });
  },
  createCommitFromTree: async ({ dir, tree, parents, message, author, ...limits }) => {
    assertObjectId({ objectId: tree });
    parents.forEach((parent) => assertObjectId({ objectId: parent }));

    const { config, env } = commitIdentity({ author });
    const commit = await git({
      subcommand: 'commit-tree',
      config,
      // "-m" takes the next argument whole, so a message that starts with "-" is never an option.
      args: [...parents.flatMap((parent) => ['-p', parent]), '-m', message, tree],
      cwd: dir,
      env,
      ...localLimits(limits),
    });

    return commit.trim();
  },
  treeOfCommit: async ({ dir, commit, ...limits }) => {
    assertObjectId({ objectId: commit });

    return resolveObjectId({ git, dir, revision: `${commit}^{tree}`, limits });
  },
  // Never forced: git refuses a commit that does not contain the branch's tip.
  pushCommit: async ({ dir, commit, branch, token, ...limits }) => {
    assertObjectId({ objectId: commit });
    assertBranch({ branch });

    await git({
      subcommand: 'push',
      env: authEnv({ token }),
      args: [REMOTE, `${commit}:${branchRef({ branch })}`],
      cwd: dir,
      ...networkLimits(limits),
    });
  },
});
