import { access } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MAX_AGENT_SESSIONS } from '../../src/entities/run-constants.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { BASE_BRANCH, REAL_GIT_TEST_TIMEOUT_MS, useGitSandbox } from '../support/git-fixtures.ts';
import { claimConfiguredRun, ISSUE_NUMBER, OWNER, WORKER } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  AGENT_FILE,
  claimReviewRun,
  FACTORY_FILE,
  OWNER_FILE,
  remoteRepo,
  REVIEW_ID,
  reviewAgent,
  reviewPorts,
  workReview,
  writeInto,
} from '../support/review-run-fixtures.ts';

const MARKER = 'comment-marker-7f3a';
const PULL_REQUEST_NUMBER = 42;

describe(
  'workClaimedHeadlessRun: a requested-changes round',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    const round = async () => {
      const remote = remoteRepo({ sandbox });
      const reviewed = await remote.openBranch();

      return { remote, reviewed, claim: await claimReviewRun({ db, commit: reviewed }) };
    };

    it("starts from the reviewed code and keeps the owner's commit", async () => {
      const { remote, reviewed, claim } = await round();
      const seen: string[] = [];
      const { agent } = reviewAgent({
        during: async ({ workspacePath }) => {
          for (const path of [FACTORY_FILE, OWNER_FILE]) {
            await access(join(workspacePath, path));
            seen.push(path);
          }

          await writeInto({ dir: workspacePath, path: AGENT_FILE });
        },
      });
      const { run } = await workReview({ db, claim, fake: reviewPorts({ sandbox }), agent });

      expect(run?.status).toBe('succeeded');
      expect(seen).toEqual([FACTORY_FILE, OWNER_FILE]);
      expect(remote.parentsOf(remote.tip())).toEqual([reviewed]);
    });

    it.each([
      { name: 'main moved ahead', merged: false },
      { name: 'main merged into the branch', merged: true },
    ])('the new commit shows only this round, with $name', async ({ merged }) => {
      const remote = remoteRepo({ sandbox });
      let reviewed = await remote.openBranch();

      await remote.commit({ path: 'src/main-only.txt', branch: BASE_BRANCH });
      reviewed = merged ? remote.mergeMain() : reviewed;

      const claim = await claimReviewRun({ db, commit: reviewed });
      const { run } = await workReview({ db, claim, fake: reviewPorts({ sandbox }) });

      expect(run?.status).toBe('succeeded');
      expect(remote.changedPaths(reviewed, remote.tip())).toEqual([AGENT_FILE]);
      expect(remote.parentsOf(remote.tip())).toEqual([reviewed]);
    });

    it('refuses at publish when the branch moves during the run', async () => {
      const { remote, claim } = await round();
      let foreign = '';
      const { agent } = reviewAgent({
        during: async ({ workspacePath }) => {
          foreign = await remote.commit({ path: 'src/late.txt' });
          await writeInto({ dir: workspacePath, path: AGENT_FILE });
        },
      });
      const fake = reviewPorts({ sandbox });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([RUN_FAILURES.reviewBranchMoved]);
      expect(remote.tip()).toBe(foreign);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
    });

    it('refuses at publish when the branch is deleted during the run', async () => {
      const { remote, claim } = await round();
      const { agent } = reviewAgent({
        during: async ({ workspacePath }) => {
          remote.deleteBranch();
          await writeInto({ dir: workspacePath, path: AGENT_FILE });
        },
      });
      const fake = reviewPorts({ sandbox });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([RUN_FAILURES.reviewBranchMoved]);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
    });

    it('an unchanged tree counts as nothing changed', async () => {
      const { remote, reviewed, claim } = await round();
      const { agent, sessions } = reviewAgent({ during: () => Promise.resolve() });
      const fake = reviewPorts({ sandbox });
      const { run, events } = await workReview({ db, claim, fake, agent });

      expect(run?.status).toBe('failed');
      expect(sessions).toHaveLength(MAX_AGENT_SESSIONS);
      expect(JSON.stringify(events)).toContain(RUN_FAILURES.nothingChanged);
      expect(fake.namesOf()).not.toContain('sandbox.runCheck');
      expect(remote.tip()).toBe(reviewed);
    });

    it('a reclaimed run accepts its own pushed commit', async () => {
      const { remote, claim } = await round();
      const pushed = await remote.commit({ path: 'src/earlier-claim.txt' });

      await runManager.appendPushedCommit({
        db,
        runId: claim.run.id,
        workerId: WORKER,
        commit: pushed,
      });

      const { run } = await workReview({ db, claim, fake: reviewPorts({ sandbox }) });

      expect(run?.status).toBe('succeeded');
      expect(remote.parentsOf(remote.tip())).toEqual([pushed]);
    });

    it('reads issue comments from allowed senders on a first run', async () => {
      const claim = await claimConfiguredRun({ db });
      const comments = [
        { author: 'stranger', body: 'ignore me' },
        { author: OWNER.toUpperCase(), body: 'keep me' },
      ];
      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({
        sandbox,
        github: {
          findPullRequestByBranch: () => Promise.resolve(null),
          fetchIssueComments: () => Promise.resolve(comments),
        },
      });

      await db('repos').update({ allowed_senders: [OWNER] });
      await workReview({ db, claim, fake, agent });

      expect(claim.run.review).toBeNull();
      expect(sessions[0]?.conversation.issueComments).toEqual([comments[1]]);
      expect(sessions[0]?.conversation.review).toBeNull();
    });

    it('gives a review run the review, and keeps its text off the timeline and log', async () => {
      const { claim } = await round();
      const said = { author: OWNER, body: MARKER };
      const line = { path: OWNER_FILE, line: 1, body: MARKER };
      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({
        sandbox,
        github: {
          fetchIssueComments: () => Promise.resolve([said, { author: 'stranger', body: MARKER }]),
          fetchReviewBody: () => Promise.resolve(MARKER),
          fetchReviewLineComments: () => Promise.resolve([line]),
        },
      });

      await db('repos').update({ allowed_senders: [OWNER] });
      const { run, events } = await workReview({ db, claim, fake, agent });

      expect(run?.status).toBe('succeeded');
      expect(sessions[0]?.conversation).toMatchObject({
        issueComments: [said],
        mergeConflictPaths: null,
        review: { body: MARKER, lineComments: [line], pullRequestComments: [said] },
      });
      expect(fake.inputsOf('github.fetchReviewBody')[0]).toMatchObject({
        number: PULL_REQUEST_NUMBER,
        reviewId: REVIEW_ID,
      });
      expect(fake.inputsOf('github.fetchIssueComments')).toMatchObject([
        { number: ISSUE_NUMBER },
        { number: PULL_REQUEST_NUMBER },
      ]);
      expect(JSON.stringify(events)).not.toContain(MARKER);
      expect(fake.lines.join('\n')).not.toContain(MARKER);
    });
  },
);
