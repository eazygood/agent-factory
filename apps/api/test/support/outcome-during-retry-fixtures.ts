import type { Knex } from 'knex';

import type { GithubPort } from '../../src/entities/run-ports.ts';
import { recordPullRequestClosed } from '../../src/managers/github/outcome-manager.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { claimNextRun, type ClaimedRun } from '../../src/managers/worker-manager.ts';
import { fakeBranchRemote } from './fake-branch-remote.ts';
import { fakePullRequests } from './fake-pull-requests.ts';
import { fakeRunPorts } from './fake-run-ports.ts';
import { WORKER, claimConfiguredRun, headlessAgent, runHeadless } from './github-run-fixtures.ts';
import { BRANCH } from './publish-branch-fixtures.ts';
import { CONFIG_REPO } from './repo-config-fixtures.ts';

const DELIVERY = { deliveryId: 'outcome-during-retry-1', event: 'pull_request', action: 'closed' };

const reviewRefused: GithubPort['requestReview'] = () =>
  Promise.reject(new Error('review request refused'));

// A first run whose review request fails on every try: its ticket is failed while its pull
// request is open, so the owner may retry it.
export const failedTicketWithOpenPullRequest = async ({ db }: { db: Knex }) => {
  const remote = fakeBranchRemote();
  const pullRequests = fakePullRequests();
  const first = await claimConfiguredRun({ db });
  const fake = fakeRunPorts({
    git: remote.git,
    github: { ...pullRequests.github, requestReview: reviewRefused },
  });
  const firstRun = await runHeadless({ db, claim: first, fake });

  return { remote, pullRequests, first, firstRun };
};

// What GitHub and its webhook do when the owner merges or closes the pull request by hand.
export const closeByHand = async ({
  db,
  pullRequests,
  merged,
}: {
  db: Knex;
  pullRequests: ReturnType<typeof fakePullRequests>;
  merged: boolean;
}): Promise<void> => {
  const [pullRequest] = pullRequests.stored;

  pullRequest!.state = 'closed';
  pullRequest!.merged = merged;
  await recordPullRequestClosed({
    db,
    delivery: DELIVERY,
    webhook: {
      kind: 'pull_request_closed',
      repoGithubId: CONFIG_REPO.githubId,
      number: pullRequest!.number,
      merged,
      headRef: BRANCH,
      headCommit: 'f'.repeat(40),
    },
  });
};

// The owner's "Try again": a new run, claimed by the worker.
export const retryAndClaim = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<ClaimedRun> => {
  await retryFailedTicket({ db, ticketId, source: 'dashboard' });

  return (await claimNextRun({ db, workerId: WORKER, agent: headlessAgent() }))!;
};
