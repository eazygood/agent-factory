import type { GitPort } from '../../entities/run-ports.ts';
import { REMOTE, assertBranch, assertObjectId, authEnv, networkLimits } from './git-call-inputs.ts';
import { resolveObjectId } from './git-resolve-object-id.ts';
import type { GitRunner } from './git-runner.ts';

const LAST_FETCHED_TIP = 'FETCH_HEAD';
const LISTING_LINE_SEPARATOR = '\n';
const LISTING_FIELD_SEPARATOR = '\t';

type RemoteOperations = Pick<GitPort, 'fetchRemoteBranch' | 'pushCommit'>;

const branchRef = ({ branch }: { branch: string }): string => `refs/heads/${branch}`;

// `ls-remote` matches a pattern against the end of a ref name too, so the exact ref is looked for.
const isBranchListed = ({ listing, branch }: { listing: string; branch: string }): boolean =>
  listing
    .split(LISTING_LINE_SEPARATOR)
    .some((line) => line.split(LISTING_FIELD_SEPARATOR)[1] === branchRef({ branch }));

// Work that talks to the remote, so each of these takes the token.
export const createRemoteOperations = ({ git }: { git: GitRunner }): RemoteOperations => ({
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
