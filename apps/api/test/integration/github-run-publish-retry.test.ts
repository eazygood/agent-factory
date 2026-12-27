import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { fakeBranchRemote, TESTED_TREE } from '../support/fake-branch-remote.ts';
import { fakePullRequests } from '../support/fake-pull-requests.ts';
import { recordingWaits } from '../support/fake-waits.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { BRANCH, publishClaim } from '../support/publish-branch-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import {
  BACKOFF_MS,
  FAILURE_TEXT,
  failing,
  failingToOpen,
  rejecting,
} from '../support/publish-retry-fixtures.ts';

describe('workClaimedHeadlessRun: publish retries', () => {
  const db = useMigratedDatabase();

  const sessionsStarted = (events: { type: string }[]) =>
    events.filter(({ type }) => type === 'agent_session_started');

  const pullRequestEvents = (events: { type: string; message: string }[]) =>
    events
      .filter(({ type }) => type.startsWith('pull_request'))
      .map(({ type, message }) => [type, message]);

  it('retries a failing push twice then succeeds', async () => {
    const waits = recordingWaits();
    const { run, events, fake } = await runScenario({
      db,
      ports: { git: { pushCommit: failing({ times: 2 }) } },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(run?.status).toBe('succeeded');
    expect(waits.delays).toEqual(BACKOFF_MS);
    expect(fake.inputsOf('git.pushCommit')).toHaveLength(3);
    expect(fake.inputsOf('github.openPullRequest')).toHaveLength(1);
    expect(finishedMessages({ events })).toEqual(['The pull request is ready for review']);
    expect(JSON.stringify(events)).not.toContain(FAILURE_TEXT);
    expect(fake.lines.join('\n')).toContain(FAILURE_TEXT);
  });

  it('gives up after three tries', async () => {
    const waits = recordingWaits();
    const { run, claim, events, fake } = await runScenario({
      db,
      ports: { git: { pushCommit: rejecting } },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(waits.delays).toEqual(BACKOFF_MS);
    expect(fake.inputsOf('git.pushCommit')).toHaveLength(3);
    expect(sessionsStarted(events)).toHaveLength(1);
    expect((await readRunRow({ db, runId: claim.run.id })).sessions_started).toBe(1);
    expect(JSON.stringify(events)).not.toContain(FAILURE_TEXT);
    expect(fake.namesOf()).not.toContain('github.openPullRequest');
  });

  it('retries a pull request that could not be opened', async () => {
    const waits = recordingWaits();
    const { run, fake } = await runScenario({
      db,
      ports: { github: { openPullRequest: failingToOpen({ times: 1 }) } },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(run?.status).toBe('succeeded');
    expect(waits.delays).toEqual([BACKOFF_MS[0]]);
    expect(fake.inputsOf('github.openPullRequest')).toHaveLength(2);
  });

  it('retries a review request that failed, updating the pull request it opened', async () => {
    const waits = recordingWaits();
    const pullRequests = fakePullRequests();
    const { run, claim, events, fake } = await runScenario({
      db,
      ports: { github: { ...pullRequests.github, requestReview: failing({ times: 1 }) } },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(run?.status).toBe('succeeded');
    expect(pullRequestEvents(events)).toEqual([['pull_request_opened', 'Pull request #42 opened']]);
    expect(fake.inputsOf('github.requestReview')).toHaveLength(2);
    expect(pullRequests.stored).toHaveLength(1);
    expect(fake.inputsOf('github.openPullRequest')).toHaveLength(1);
    expect(fake.inputsOf('github.updatePullRequest')).toMatchObject([
      { number: 42, reopen: false },
    ]);
    expect(await readRunRow({ db, runId: claim.run.id })).toMatchObject({
      pull_request_number: 42,
    });
  });

  it('records a reopened pull request as reopened once, whatever the retry finds', async () => {
    const pullRequests = fakePullRequests({
      existing: [{ number: 7, head: BRANCH, state: 'closed', merged: false, body: 'older' }],
    });
    const { events } = await runScenario({
      db,
      ports: { github: { ...pullRequests.github, requestReview: failing({ times: 1 }) } },
    });

    expect(pullRequestEvents(events)).toEqual([
      ['pull_request_reopened', 'Pull request #7 reopened'],
    ]);
  });

  it('foreign commits are not retried', async () => {
    const waits = recordingWaits();
    const remote = fakeBranchRemote();

    const claim = await claimConfiguredRun({ db });
    const { events, fake } = await publishClaim({
      db,
      claim,
      remote,
      // Lands during the run, after the start was checked, so publish is what finds it.
      git: {
        applyPatch: () => {
          remote.land({ parents: [], tree: 'cafe'.repeat(10) });

          return Promise.resolve(TESTED_TREE);
        },
      },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.foreignCommits]);
    expect(waits.delays).toEqual([]);
    // One at prepare, one at publish: the refusal is not tried again.
    expect(fake.inputsOf('git.fetchRemoteBranch')).toHaveLength(2);
  });
});
