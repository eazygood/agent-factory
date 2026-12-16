import { GIT_LOCAL_TIMEOUT_MS, GIT_NETWORK_TIMEOUT_MS } from '../../entities/run-constants.ts';
import type { CallLimits, CommitAuthor } from '../../entities/run-ports.ts';

const BASIC_AUTH_USER = 'x-access-token';
export const REMOTE = 'origin';
export const APPLY_TO_INDEX_ARGS = ['--index', '--whitespace=nowarn', '-'];
// A name that cannot start with "-", "+" or ":", so it can never read as an option or a refspec.
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
// A sha or a ref, never something that starts with "-" and so reads as an option.
const REVISION = /^[0-9A-Za-z][0-9A-Za-z._/~^-]*$/;
// A full object id, SHA-1 or SHA-256, so a ref name or an option can never stand in for one.
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// Visible ASCII only, so nothing in a token can end the header line it is put in.
const PLAIN_TOKEN = /^[\x21-\x7e]+$/;
const BRANCH_MESSAGE = 'The branch name is not valid';
const OBJECT_ID_MESSAGE = 'The object id is not valid';
const TOKEN_MESSAGE = 'The GitHub token is not a plain token';

export const assertBranch = ({ branch }: { branch: string }): void => {
  if (!BRANCH_NAME.test(branch)) {
    throw new Error(BRANCH_MESSAGE);
  }
};

export const assertRevision = ({
  revision,
  role,
}: {
  revision: string;
  role: 'base' | 'head';
}): void => {
  if (!REVISION.test(revision)) {
    throw new Error(`The ${role} revision is not valid`);
  }
};

export const assertObjectId = ({ objectId }: { objectId: string }): void => {
  if (!OBJECT_ID.test(objectId)) {
    throw new Error(OBJECT_ID_MESSAGE);
  }
};

// The header goes through git's environment config (git 2.31 or later), not a "-c" argument:
// argv is readable by every local user, a process's environment is not.
export const authEnv = ({ token }: { token: string }): Record<string, string> => {
  if (!PLAIN_TOKEN.test(token)) {
    throw new Error(TOKEN_MESSAGE);
  }

  const credentials = Buffer.from(`${BASIC_AUTH_USER}:${token}`).toString('base64');

  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraheader',
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${credentials}`,
  };
};

// Who a commit is credited to, whatever the machine's own git identity says.
export const commitIdentity = ({
  author,
}: {
  author: CommitAuthor;
}): { config: string[]; env: Record<string, string> } => ({
  config: [`user.name=${author.name}`, `user.email=${author.email}`, 'commit.gpgsign=false'],
  env: {
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: author.name,
    GIT_COMMITTER_EMAIL: author.email,
  },
});

// The caller's timeout wins; without one a call gets the default for its kind.
export const networkLimits = ({ signal, timeoutMs }: CallLimits): CallLimits => ({
  signal,
  timeoutMs: timeoutMs ?? GIT_NETWORK_TIMEOUT_MS,
});
export const localLimits = ({ signal, timeoutMs }: CallLimits): CallLimits => ({
  signal,
  timeoutMs: timeoutMs ?? GIT_LOCAL_TIMEOUT_MS,
});
