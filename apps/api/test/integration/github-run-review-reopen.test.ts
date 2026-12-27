import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { REAL_GIT_TEST_TIMEOUT_MS, useGitSandbox } from '../support/git-fixtures.ts';
import { claimConfiguredRun } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  OPEN_PULL_REQUEST,
  remoteRepo,
  REVIEW_ID,
  reviewAgent,
  reviewPorts,
  workReview,
} from '../support/review-run-fixtures.ts';

const CLOSED_PULL_REQUEST = { ...OPEN_PULL_REQUEST, state: 'closed' as const };

describe(
  'workClaimedHeadlessRun: a run without a review on a branch an earlier run pushed',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    // An earlier run of the same ticket pushed the branch's tip; `reviewId` says it was a round.
    const work = async ({
      reviewId,
      pullRequest,
    }: {
      reviewId: number | null;
      pullRequest: typeof OPEN_PULL_REQUEST | typeof CLOSED_PULL_REQUEST;
    }) => {
      const remote = remoteRepo({ sandbox });
      const tip = await remote.openBranch();
      const claim = await claimConfiguredRun({ db });

      await db(DbTables.Runs).insert({
        ticket_id: claim.ticket.id,
        agent: HEADLESS_AGENT_NAME,
        status: 'succeeded',
        review_id: reviewId,
        reviewed_commit: reviewId === null ? null : tip,
        pushed_commits: [tip],
      });

      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({
        sandbox,
        github: { findPullRequestByBranch: () => Promise.resolve(pullRequest) },
      });
      const { run, finished } = await workReview({ db, claim, fake, agent });

      return { remote, tip, run, finished, sessions, fake };
    };

    it('refuses before any session while the pull request holds a review round', async () => {
      const { remote, tip, finished, sessions, fake } = await work({
        reviewId: REVIEW_ID,
        pullRequest: OPEN_PULL_REQUEST,
      });

      expect(finished).toEqual([RUN_FAILURES.reviewRoundOnBranch]);
      expect(sessions).toEqual([]);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
      expect(remote.tip()).toBe(tip);
    });

    it('refuses a tip the factory did not push before any session, pull request closed', async () => {
      const remote = remoteRepo({ sandbox });
      const tip = await remote.openBranch();
      const claim = await claimConfiguredRun({ db });
      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({
        sandbox,
        github: { findPullRequestByBranch: () => Promise.resolve(CLOSED_PULL_REQUEST) },
      });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([RUN_FAILURES.foreignCommits]);
      expect(sessions).toEqual([]);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
      expect(remote.tip()).toBe(tip);
    });

    it.each([
      { name: 'the pull request is closed', reviewId: REVIEW_ID, pullRequest: CLOSED_PULL_REQUEST },
      { name: 'no review round pushed the tip', reviewId: null, pullRequest: OPEN_PULL_REQUEST },
    ])('starts fresh when $name', async ({ reviewId, pullRequest }) => {
      const { run, sessions } = await work({ reviewId, pullRequest });

      expect(run?.status).toBe('succeeded');
      expect(sessions).toHaveLength(1);
    });
  },
);
