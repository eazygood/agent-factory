import { describe, expect, it } from 'vitest';

import { finishedMessages } from '../support/github-run-fixtures.ts';
import { fakePullRequests, type StoredPullRequest } from '../support/fake-pull-requests.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  CAUSES,
  interruptedAfter,
  runInterrupted,
  type Cause,
} from '../support/publish-interruption-fixtures.ts';
import { BRANCH } from '../support/publish-branch-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const EARLIER_NUMBER = 7;

const earlier = ({ state }: Pick<StoredPullRequest, 'state'>): StoredPullRequest => ({
  number: EARLIER_NUMBER,
  head: BRANCH,
  state,
  merged: false,
  body: 'older description',
});

type Outcome = Awaited<ReturnType<typeof runInterrupted>>;

// A stop or a lost lease is final: no try again, no wait, and a message only for the stop.
const expectEndedFor = ({ cause, outcome }: { cause: Cause; outcome: Outcome }) => {
  expect(outcome.run?.status).toBe(cause.runStatus);
  expect(finishedMessages({ events: outcome.events })).toEqual(cause.finishedMessages);
  expect(outcome.waits.delays).toEqual([]);
  expect(outcome.fake.inputsOf('git.pushCommit')).toHaveLength(1);
};

describe('workClaimedHeadlessRun: every pull request write is cleared right before it', () => {
  const db = useMigratedDatabase();

  it.each(CAUSES)(
    'pushes nothing when $name lands while the lookup before the push is awaited',
    async (cause) => {
      const pullRequests = fakePullRequests();
      const outcome = await runInterrupted({
        db,
        cause,
        github: (interrupt) => ({
          ...pullRequests.github,
          findPullRequestByBranch: interruptedAfter({
            call: pullRequests.github.findPullRequestByBranch!,
            interrupt,
          }),
        }),
      });

      expect(outcome.run?.status).toBe(cause.runStatus);
      expect(finishedMessages({ events: outcome.events })).toEqual(cause.finishedMessages);
      expect(outcome.fake.inputsOf('git.pushCommit')).toEqual([]);
      expect(pullRequests.stored).toEqual([]);
    },
  );

  describe.each(CAUSES)('when $name lands while the lookup after the push is awaited', (cause) => {
    const lookup = ({ existing }: { existing: StoredPullRequest[] }) => {
      const pullRequests = fakePullRequests({ existing });
      let lookups = 0;
      // The first lookup is the merge check before the push; the cause lands on the second.
      const github = (interrupt: () => Promise<void>) => ({
        ...pullRequests.github,
        findPullRequestByBranch: interruptedAfter({
          call: pullRequests.github.findPullRequestByBranch!,
          interrupt: () => {
            lookups += 1;

            return lookups > 1 ? interrupt() : Promise.resolve();
          },
        }),
      });

      return { pullRequests, github };
    };

    it('opens no pull request', async () => {
      const { pullRequests, github } = lookup({ existing: [] });
      const outcome = await runInterrupted({ db, cause, github });

      expectEndedFor({ cause, outcome });
      expect(outcome.fake.inputsOf('github.openPullRequest')).toEqual([]);
      expect(pullRequests.stored).toEqual([]);
    });

    it('updates no open pull request', async () => {
      const { pullRequests, github } = lookup({ existing: [earlier({ state: 'open' })] });
      const outcome = await runInterrupted({ db, cause, github });

      expectEndedFor({ cause, outcome });
      expect(outcome.fake.inputsOf('github.updatePullRequest')).toEqual([]);
      expect(pullRequests.stored[0]!.body).toBe('older description');
    });

    it('reopens no closed pull request', async () => {
      const { pullRequests, github } = lookup({ existing: [earlier({ state: 'closed' })] });
      const outcome = await runInterrupted({ db, cause, github });

      expectEndedFor({ cause, outcome });
      expect(outcome.fake.inputsOf('github.updatePullRequest')).toEqual([]);
      expect(pullRequests.stored[0]!.state).toBe('closed');
    });
  });

  describe.each(CAUSES)('when $name lands while a refused reopen is awaited', (cause) => {
    it('opens no new pull request in its place', async () => {
      const pullRequests = fakePullRequests({
        existing: [earlier({ state: 'closed' })],
        reopenRefused: true,
      });
      const outcome = await runInterrupted({
        db,
        cause,
        github: (interrupt) => ({
          ...pullRequests.github,
          updatePullRequest: interruptedAfter({
            call: pullRequests.github.updatePullRequest!,
            interrupt,
          }),
        }),
      });

      expectEndedFor({ cause, outcome });
      expect(outcome.fake.inputsOf('github.updatePullRequest')).toMatchObject([
        { number: EARLIER_NUMBER, reopen: true },
      ]);
      expect(outcome.fake.inputsOf('github.openPullRequest')).toEqual([]);
      expect(pullRequests.stored).toHaveLength(1);
    });
  });

  // A lost lease is already caught by the fenced write that records the number, so only a stop
  // reaches the review request unless it is cleared too.
  it('requests no review when a stop lands while the pull request is being opened', async () => {
    const [stop] = CAUSES;
    const pullRequests = fakePullRequests();
    const outcome = await runInterrupted({
      db,
      cause: stop!,
      github: (interrupt) => ({
        ...pullRequests.github,
        openPullRequest: interruptedAfter({
          call: pullRequests.github.openPullRequest!,
          interrupt,
        }),
      }),
    });

    expectEndedFor({ cause: stop!, outcome });
    expect(outcome.fake.inputsOf('github.requestReview')).toEqual([]);
    expect(await readRunRow({ db, runId: outcome.claim.run.id })).toMatchObject({
      pull_request_number: 42,
    });
  });
});
