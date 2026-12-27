import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import type { GithubPort } from '../../src/entities/run-ports.ts';
import { BASE_BRANCH, REAL_GIT_TEST_TIMEOUT_MS, useGitSandbox } from '../support/git-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  claimReviewRun,
  OPEN_PULL_REQUEST,
  remoteRepo,
  reviewAgent,
  reviewPorts,
  workReview,
} from '../support/review-run-fixtures.ts';

type Remote = ReturnType<typeof remoteRepo>;

const PROTECTED_LIST = '.github/factory-protected-paths';
const OVER_LIMIT = 'x'.repeat(20_001);
const NOT_UTF8 = Buffer.from([0x68, 0xe9, 0x0a]);

type Refusal = {
  name: string;
  message: string;
  // What happens to the remote after the review, or, with `reviewIt`, before it.
  change?: (remote: Remote) => unknown;
  reviewIt?: boolean;
  github?: Partial<GithubPort>;
};

const pullRequestIs = (
  found: Awaited<ReturnType<GithubPort['findPullRequestByBranch']>>,
): Partial<GithubPort> => ({ findPullRequestByBranch: () => Promise.resolve(found) });

const REFUSALS: Refusal[] = [
  {
    name: 'a moved branch',
    message: RUN_FAILURES.reviewBranchMoved,
    change: (remote) => remote.commit({ path: 'src/later.txt' }),
  },
  {
    name: 'a deleted branch',
    message: RUN_FAILURES.reviewBranchMoved,
    change: (remote) => remote.deleteBranch(),
  },
  {
    name: 'a closed pull request',
    message: RUN_FAILURES.reviewPullRequestClosed,
    github: pullRequestIs({ ...OPEN_PULL_REQUEST, state: 'closed' }),
  },
  {
    name: 'a merged pull request',
    message: RUN_FAILURES.reviewPullRequestClosed,
    github: pullRequestIs({ ...OPEN_PULL_REQUEST, state: 'closed', merged: true }),
  },
  {
    name: 'no pull request',
    message: RUN_FAILURES.reviewPullRequestClosed,
    github: pullRequestIs(null),
  },
  {
    name: 'a pull request that changes .github',
    message: RUN_FAILURES.reviewProtectedPath,
    change: (remote) => remote.commit({ path: '.github/workflows/new.yml' }),
    reviewIt: true,
  },
  {
    name: 'a pull request that changes a protected path',
    message: RUN_FAILURES.reviewProtectedPath,
    change: async (remote) => {
      await remote.commit({
        path: PROTECTED_LIST,
        content: 'src/owner.txt\n',
        branch: BASE_BRANCH,
      });
    },
  },
  {
    name: 'a diff that quotes a .github header',
    message: RUN_FAILURES.reviewProtectedPath,
    // The added line reads "+++ b/.github/..." in the patch, which the later gate refuses.
    change: (remote) =>
      remote.commit({ path: 'src/notes.txt', content: '++ b/.github/workflows/new.yml\n' }),
    reviewIt: true,
  },
  {
    name: 'a diff that is not plain text',
    message: RUN_FAILURES.reviewDiffUnusable,
    change: (remote) => remote.commit({ path: 'src/latin1.txt', content: NOT_UTF8 }),
    reviewIt: true,
  },
  {
    name: 'a review that is too long',
    message: RUN_FAILURES.reviewTooLong,
    github: { fetchReviewBody: () => Promise.resolve(OVER_LIMIT) },
  },
  {
    name: 'comments that cannot be read',
    message: RUN_FAILURES.cloneFailed,
    github: { fetchIssueComments: () => Promise.reject(new Error('502')) },
  },
];

describe(
  'workClaimedHeadlessRun: a requested-changes round refused before any session',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    it.each(REFUSALS)('refuses $name', async ({ message, change, reviewIt, github = {} }) => {
      const remote = remoteRepo({ sandbox });
      let reviewed = await remote.openBranch();

      await change?.(remote);
      reviewed = reviewIt ? remote.tip() : reviewed;

      const claim = await claimReviewRun({ db, commit: reviewed });
      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({ sandbox, github });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([message]);
      expect(sessions).toEqual([]);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
    });
  },
);
