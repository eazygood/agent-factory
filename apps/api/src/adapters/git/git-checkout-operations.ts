import type { GitPort } from '../../entities/run-ports.ts';
import {
  APPLY_TO_INDEX_ARGS,
  assertObjectId,
  commitIdentity,
  localLimits,
} from './git-call-inputs.ts';
import { resolveObjectId } from './git-resolve-object-id.ts';
import type { GitRunner } from './git-runner.ts';

const TREE_OF_HEAD = 'HEAD^{tree}';

type CheckoutOperations = Pick<
  GitPort,
  'cloneLocal' | 'applyPatch' | 'createCommitFromTree' | 'treeOfCommit'
>;

// The local half of git: cloneLocal creates a checkout and the rest work inside one, none of it
// over the network, so none of these takes a token.
export const createCheckoutOperations = ({ git }: { git: GitRunner }): CheckoutOperations => ({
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
});
