import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakePullRequests, type StoredPullRequest } from '../support/fake-pull-requests.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { recordingWaits } from '../support/fake-waits.ts';
import {
  LINT_CHECK,
  TESTS_CHECK,
  finishedMessages,
  readEvents,
  runHeadless,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { BRANCH, claimFollowingRun } from '../support/publish-branch-fixtures.ts';
import { storeConfig } from '../support/repo-config-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const OLD_BRANCH = 'factory/issue-12-run-3';
const OLD_NUMBER = 7;
// The branch's pull request is looked up before the push, for a merge, and after it, to write it.
const BEFORE_AND_AFTER_PUSH = [{ branch: BRANCH }, { branch: BRANCH }];

const earlier = ({
  state,
  merged = false,
}: Pick<StoredPullRequest, 'state'> & { merged?: boolean }) => ({
  number: OLD_NUMBER,
  head: BRANCH,
  state,
  merged,
  body: 'older description',
});

describe('workClaimedHeadlessRun: one pull request per issue', () => {
  const db = useMigratedDatabase();

  const typesOf = (events: { type: string }[]) =>
    events.map(({ type }) => type).filter((type) => type.startsWith('pull_request'));

  it('opens a pull request on first publish', async () => {
    const github = fakePullRequests();
    const { run, events, fake } = await runScenario({ db, ports: { github: github.github } });

    expect(run).toMatchObject({ status: 'succeeded', pullRequestNumber: 42 });
    expect(github.stored).toMatchObject([{ number: 42, head: BRANCH, state: 'open' }]);
    expect(fake.inputsOf('github.findPullRequestByBranch')).toMatchObject(BEFORE_AND_AFTER_PUSH);
    expect(typesOf(events)).toEqual(['pull_request_opened']);
    expect(events.find(({ type }) => type === 'pull_request_opened')?.message).toBe(
      'Pull request #42 opened',
    );
  });

  it('updates the open pull request on a later run', async () => {
    const github = fakePullRequests();
    const first = await runScenario({ db, ports: { github: github.github } });

    await storeConfig({ db, repoId: first.claim.ticket.repoId, checks: [TESTS_CHECK, LINT_CHECK] });

    const second = await claimFollowingRun({ db, ticketId: first.claim.ticket.id });
    const fake = fakeRunPorts({ github: github.github });
    const run = await runHeadless({ db, claim: second, fake });
    const events = await readEvents({ db, ticketId: second.ticket.id });

    expect(run).toMatchObject({ status: 'succeeded', pullRequestNumber: 42 });
    expect(github.stored).toHaveLength(1);
    expect(github.stored[0]!.body).toContain('- lint: exit 0');
    expect(fake.namesOf()).not.toContain('github.openPullRequest');
    expect(fake.inputsOf('github.updatePullRequest')).toMatchObject([
      { number: 42, reopen: false },
    ]);
    expect(typesOf(events)).toEqual(['pull_request_opened', 'pull_request_updated']);
    expect(events.at(-2)).toMatchObject({
      type: 'pull_request_updated',
      message: 'Pull request #42 updated',
      payload: { number: 42, source: 'worker' },
    });
    expect(finishedMessages({ events }).at(-1)).toBe('The pull request is ready for review');
  });

  it('reopens a closed pull request', async () => {
    const github = fakePullRequests({ existing: [earlier({ state: 'closed' })] });
    const { run, events, fake } = await runScenario({ db, ports: { github: github.github } });

    expect(run).toMatchObject({ status: 'succeeded', pullRequestNumber: OLD_NUMBER });
    expect(github.stored).toMatchObject([{ number: OLD_NUMBER, state: 'open' }]);
    expect(fake.inputsOf('github.updatePullRequest')).toMatchObject([
      { number: OLD_NUMBER, reopen: true },
    ]);
    expect(typesOf(events)).toEqual(['pull_request_reopened']);
    expect(events.find(({ type }) => type === 'pull_request_reopened')?.message).toBe(
      `Pull request #${OLD_NUMBER} reopened`,
    );
  });

  it('opens a new one when reopening is refused', async () => {
    const github = fakePullRequests({
      existing: [earlier({ state: 'closed' })],
      reopenRefused: true,
    });
    const { run, events, fake } = await runScenario({ db, ports: { github: github.github } });

    expect(run).toMatchObject({ status: 'succeeded', pullRequestNumber: 42 });
    expect(github.stored.map(({ number, state }) => [number, state])).toEqual([
      [OLD_NUMBER, 'closed'],
      [42, 'open'],
    ]);
    expect(fake.inputsOf('github.updatePullRequest')).toMatchObject([
      { number: OLD_NUMBER, reopen: true },
    ]);
    expect(fake.inputsOf('github.openPullRequest')).toHaveLength(1);
    expect(typesOf(events)).toEqual(['pull_request_opened']);
  });

  it('fails when the pull request was merged, without a push, a wait or a second try', async () => {
    const waits = recordingWaits();
    const github = fakePullRequests({ existing: [earlier({ state: 'closed', merged: true })] });
    const { events, fake } = await runScenario({
      db,
      ports: { github: github.github },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(waits.delays).toEqual([]);
    expect(fake.inputsOf('git.pushCommit')).toEqual([]);
    expect(fake.namesOf()).not.toContain('github.openPullRequest');
    expect(fake.inputsOf('github.updatePullRequest')).toEqual([]);
  });

  it('a PR opened before a crash is found by branch', async () => {
    const github = fakePullRequests({ existing: [earlier({ state: 'open' })] });
    const { run, claim, events, fake } = await runScenario({
      db,
      ports: { github: github.github },
    });
    const row = await readRunRow({ db, runId: claim.run.id });

    expect(row['pull_request_number']).toBe(OLD_NUMBER);
    expect(run?.status).toBe('succeeded');
    expect(github.stored).toHaveLength(1);
    expect(fake.namesOf()).not.toContain('github.openPullRequest');
    expect(typesOf(events)).toEqual(['pull_request_updated']);
  });

  it('a ticket whose earlier PR used a run-id branch gets a new PR', async () => {
    const failed = await runScenario({
      db,
      ports: { github: { openPullRequest: () => Promise.reject(new Error('not opened')) } },
    });

    await db(DbTables.Runs)
      .where({ id: failed.claim.run.id })
      .update({ branch: OLD_BRANCH, pull_request_number: OLD_NUMBER });

    const github = fakePullRequests({
      existing: [{ ...earlier({ state: 'open' }), head: OLD_BRANCH }],
    });
    const next = await claimFollowingRun({ db, ticketId: failed.claim.ticket.id });
    const fake = fakeRunPorts({ github: github.github });
    const run = await runHeadless({ db, claim: next, fake });

    expect(run).toMatchObject({ status: 'succeeded', branch: BRANCH, pullRequestNumber: 42 });
    expect(fake.inputsOf('github.findPullRequestByBranch')).toMatchObject(BEFORE_AND_AFTER_PUSH);
    expect(github.stored).toMatchObject([
      { number: OLD_NUMBER, head: OLD_BRANCH, body: 'older description' },
      { number: 42, head: BRANCH },
    ]);
    expect(fake.namesOf()).not.toContain('github.updatePullRequest');
  });
});
