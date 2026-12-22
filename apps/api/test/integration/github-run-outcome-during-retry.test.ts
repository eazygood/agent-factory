import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import type { GithubPort } from '../../src/entities/run-ports.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  finishedMessages,
  headlessAgent,
  readEvents,
  readStage,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  closeByHand,
  failedTicketWithOpenPullRequest,
  retryAndClaim,
} from '../support/outcome-during-retry-fixtures.ts';

// A merge or a close the owner makes by hand is final: a retry that was already running when it
// landed neither pushes onto the merged branch nor moves the ticket the webhook moved.
describe('workClaimedHeadlessRun: a pull request merged or closed while a retry runs', () => {
  const db = useMigratedDatabase();

  it('pushes nothing onto a merged branch and leaves the ticket done', async () => {
    const { remote, pullRequests, first, firstRun } = await failedTicketWithOpenPullRequest({ db });
    const ticketId = first.ticket.id;

    expect(firstRun?.status).toBe('failed');
    expect(pullRequests.stored).toMatchObject([{ state: 'open', merged: false }]);

    const second = await retryAndClaim({ db, ticketId });
    const tipBeforeMerge = remote.tip();
    const mergedMidSession = headlessAgent({
      workTicket: async () => {
        await closeByHand({ db, pullRequests, merged: true });

        return { status: 'succeeded', message: 'Agent finished' };
      },
    });
    const fake = fakeRunPorts({ git: remote.git, github: pullRequests.github });
    const secondRun = await runHeadless({ db, claim: second, fake, agent: mergedMidSession });
    const events = await readEvents({ db, ticketId });

    expect(secondRun).toMatchObject({ id: second.run.id, status: 'failed' });
    expect(fake.inputsOf('git.pushCommit')).toEqual([]);
    expect(remote.tip()).toBe(tipBeforeMerge);
    expect(finishedMessages({ events })).toEqual([
      RUN_FAILURES.publishFailed,
      RUN_FAILURES.publishFailed,
    ]);
    expect(await readStage({ db, ticketId })).toBe('done');
  });

  // The close attaches to the retry, the newest run that holds the number, and moves its ticket to
  // failed; the run still finishes as it did its work, but the ticket stays failed and retryable,
  // not in review with a closed pull request that nothing would ever move again.
  it('leaves the ticket failed when the pull request is closed between reopen and success', async () => {
    const { pullRequests, first } = await failedTicketWithOpenPullRequest({ db });
    const ticketId = first.ticket.id;

    await closeByHand({ db, pullRequests, merged: false });

    const second = await retryAndClaim({ db, ticketId });
    const closedAfterReopen: GithubPort['requestReview'] = () =>
      closeByHand({ db, pullRequests, merged: false });
    const fake = fakeRunPorts({
      github: { ...pullRequests.github, requestReview: closedAfterReopen },
    });
    const secondRun = await runHeadless({ db, claim: second, fake });
    const events = await readEvents({ db, ticketId });
    const outcomes = events
      .map(({ type }) => type)
      .filter((type) => ['pull_request_reopened', 'pull_request_closed'].includes(type));

    expect(secondRun).toMatchObject({ id: second.run.id, status: 'succeeded' });
    expect(outcomes).toEqual([
      'pull_request_closed',
      'pull_request_closed',
      'pull_request_reopened',
    ]);
    expect(await readStage({ db, ticketId })).toBe('failed');
    expect(await retryFailedTicket({ db, ticketId, source: 'dashboard' })).toMatchObject({
      queued: true,
    });
  });
});
