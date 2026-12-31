import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { recordPullRequestClosed } from '../../src/managers/github/outcome-manager.ts';
import { PULL_REQUEST, TREE_HASH } from '../support/fake-run-ports.ts';
import { finishedMessages, readStage, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CONFIG_REPO } from '../support/repo-config-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const FAILURE_TEXT = 'ghs_leaked_by_github_response_body';
const MERGE_DELIVERY = 'delivery-merged-after-review-failure';

const rejecting = () => Promise.reject(new Error(FAILURE_TEXT));

describe('workClaimedHeadlessRun: publish failures', () => {
  const db = useMigratedDatabase();

  it('names the branch in the log and keeps error text off the timeline when the PR fails', async () => {
    const { claim, run, events, fake, branch } = await runScenario({
      db,
      ports: { github: { openPullRequest: rejecting } },
    });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(JSON.stringify(events)).not.toContain(FAILURE_TEXT);
    expect(fake.lines.some((line) => line.includes(branch))).toBe(true);
    expect(fake.lines.join('\n')).toContain(FAILURE_TEXT);
    expect(fake.namesOf()).not.toContain('github.requestReview');
    expect(fake.namesOf()).not.toContain('workspace.remove');
    expect(await readRunRow({ db, runId: claim.run.id })).toMatchObject({
      status: 'failed',
      branch,
      pull_request_number: null,
    });
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
  });

  it('fails without opening a pull request when the push fails', async () => {
    const { events, fake, branch } = await runScenario({
      db,
      ports: { git: { pushCommit: rejecting } },
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(JSON.stringify(events)).not.toContain(FAILURE_TEXT);
    expect(fake.namesOf()).not.toContain('github.openPullRequest');
    expect(fake.lines.some((line) => line.includes(`Pushed branch ${branch}`))).toBe(false);
  });

  it('keeps the pull request on the run when asking for the review fails', async () => {
    const { claim, events, fake } = await runScenario({
      db,
      ports: { github: { requestReview: rejecting } },
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(JSON.stringify(events)).not.toContain(FAILURE_TEXT);
    expect(fake.lines.some((line) => line.includes(PULL_REQUEST.url))).toBe(true);
    expect(await readRunRow({ db, runId: claim.run.id })).toMatchObject({
      status: 'failed',
      pull_request_number: PULL_REQUEST.number,
      pull_request_url: PULL_REQUEST.url,
    });
  });

  it('still moves the ticket to done when that pull request is merged', async () => {
    const { claim, branch } = await runScenario({
      db,
      ports: { github: { requestReview: rejecting } },
    });

    const outcome = await recordPullRequestClosed({
      db,
      delivery: { deliveryId: MERGE_DELIVERY, event: 'pull_request', action: 'closed' },
      webhook: {
        kind: 'pull_request_closed',
        repoGithubId: CONFIG_REPO.githubId,
        number: PULL_REQUEST.number,
        merged: true,
        headRef: branch,
        headCommit: 'f'.repeat(40),
      },
    });

    expect(outcome).toBe('handled');
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('done');
  });

  it.each([
    ['exporting the patch', { sandbox: { exportPatch: rejecting } }],
    ['minting the publish token', { github: { mintInstallationToken: rejectsSecondMint() } }],
    ['applying the patch', { git: { applyPatch: rejectsSecondApply() } }],
    ['fetching the branch', { git: { fetchRemoteBranch: rejectsSecondFetch() } }],
    ['committing the tree', { git: { createCommitFromTree: rejecting } }],
    ['listing the committed paths', { git: { changedPaths: rejecting } }],
  ])('fails with the publish message when %s throws', async (_name, ports) => {
    const { events, fake } = await runScenario({ db, ports });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(JSON.stringify(events)).not.toContain(FAILURE_TEXT);
    expect(fake.namesOf()).not.toContain('git.pushCommit');
  });

  it('still succeeds when the workspace cannot be removed afterwards', async () => {
    const { run, events, fake } = await runScenario({
      db,
      ports: { workspace: { remove: rejecting } },
    });

    expect(run?.status).toBe('succeeded');
    expect(finishedMessages({ events })).toHaveLength(1);
    expect(fake.lines.join('\n')).toContain(FAILURE_TEXT);
  });
});

// The first apply is the checks', the second is publishing's.
function rejectsSecondApply() {
  let applied = 0;

  return () => {
    applied += 1;

    return applied === 1 ? Promise.resolve(TREE_HASH) : rejecting();
  };
}

// The first mint is the clone's, the second is publishing's.
function rejectsSecondMint() {
  let minted = 0;

  return () => {
    minted += 1;

    return minted === 1 ? Promise.resolve('ghs_clone_token') : rejecting();
  };
}

// The first fetch is the start's branch check, the second is publishing's.
function rejectsSecondFetch() {
  let fetched = 0;

  return () => {
    fetched += 1;

    return fetched === 1 ? Promise.resolve(null) : rejecting();
  };
}
