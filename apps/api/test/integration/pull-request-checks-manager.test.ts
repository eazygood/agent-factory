import { beforeEach, describe, expect, it } from 'vitest';

import type { PullRequestChecks } from '../../src/entities/github-pull-request-types.ts';
import { githubManager, ticketManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeRunPorts, type FakeRunPorts } from '../support/fake-run-ports.ts';
import { capturingLogger, readEvents, WORKER } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { pullRequestNumberOf, seedReviewTicket } from '../support/merge-conflict-fixtures.ts';
import { seedConfigRepo } from '../support/repo-config-fixtures.ts';

const FAILED_MESSAGE = 'Checks failed on the pull request';
const PASSED_MESSAGE = 'Checks passed on the pull request';

describe('pull request checks manager', () => {
  const db = useMigratedDatabase();
  const answers = new Map<number, PullRequestChecks | Error>();
  let fake: FakeRunPorts;

  beforeEach(async () => {
    answers.clear();
    fake = fakeRunPorts({
      github: {
        fetchPullRequestChecks: ({ number }) => {
          const answer = answers.get(number) ?? 'pending';

          return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
        },
      },
    });
    await seedConfigRepo({ db });
  });

  const refresh = ({ logger = capturingLogger() } = {}) =>
    githubManager.pullRequestChecksManager.refreshFailedChecks({
      db,
      github: fake.ports.github,
      actor: WORKER,
      logger,
    });
  const failedChecks = async ({ ticketId }: { ticketId: number }) =>
    (await ticketManager.findOne({ db, ticketId }))!.hasFailedChecks;
  const checkEvents = async ({ ticketId }: { ticketId: number }) =>
    (await readEvents({ db, ticketId })).filter(({ type }) =>
      type.startsWith('pull_request_checks'),
    );
  const setAnswer = ({
    issueNumber,
    answer,
  }: {
    issueNumber: number;
    answer: PullRequestChecks | Error;
  }) => answers.set(pullRequestNumberOf({ issueNumber }), answer);

  it('records a failure once across two passes, with a fixed message and the number only', async () => {
    const { ticketId } = await seedReviewTicket({ db, issueNumber: 12 });

    setAnswer({ issueNumber: 12, answer: 'failed' });

    await expect(refresh()).resolves.toBe(1);
    await expect(refresh()).resolves.toBe(0);
    expect(await failedChecks({ ticketId })).toBe(true);
    expect(await checkEvents({ ticketId })).toEqual([
      {
        type: 'pull_request_checks_failed',
        message: FAILED_MESSAGE,
        actor: WORKER,
        simulated: false,
        payload: { pullRequestNumber: pullRequestNumberOf({ issueNumber: 12 }) },
      },
    ]);
  });

  it.each(['pending', 'closed'] as const)(
    'changes nothing while GitHub says %s',
    async (answer) => {
      const { ticketId } = await seedReviewTicket({ db, issueNumber: 12 });

      setAnswer({ issueNumber: 12, answer: 'failed' });
      await refresh();
      setAnswer({ issueNumber: 12, answer });

      await expect(refresh()).resolves.toBe(0);
      expect(await failedChecks({ ticketId })).toBe(true);
      expect(await checkEvents({ ticketId })).toHaveLength(1);
    },
  );

  it('records nothing for running checks on a ticket that never failed', async () => {
    const { ticketId } = await seedReviewTicket({ db, issueNumber: 12 });

    await expect(refresh()).resolves.toBe(0);
    expect(await checkEvents({ ticketId })).toEqual([]);
  });

  it('clears the flag when a later commit passes, once', async () => {
    const { ticketId } = await seedReviewTicket({ db, issueNumber: 12 });

    setAnswer({ issueNumber: 12, answer: 'failed' });
    await refresh();
    setAnswer({ issueNumber: 12, answer: 'passed' });

    await expect(refresh()).resolves.toBe(1);
    await expect(refresh()).resolves.toBe(0);
    expect(await failedChecks({ ticketId })).toBe(false);
    expect((await checkEvents({ ticketId })).map(({ message }) => message)).toEqual([
      FAILED_MESSAGE,
      PASSED_MESSAGE,
    ]);
  });

  it('records no pass for a ticket whose checks never failed', async () => {
    const { ticketId } = await seedReviewTicket({ db, issueNumber: 12 });

    setAnswer({ issueNumber: 12, answer: 'passed' });

    await expect(refresh()).resolves.toBe(0);
    expect(await checkEvents({ ticketId })).toEqual([]);
  });

  it('clears the flag when the ticket leaves review, and stops asking about it', async () => {
    const { ticketId } = await seedReviewTicket({ db, issueNumber: 12 });

    setAnswer({ issueNumber: 12, answer: 'failed' });
    await refresh();
    await ticketManager.updateOne({ db, ticketId, stage: 'done' });

    expect(await failedChecks({ ticketId })).toBe(false);
    await expect(refresh()).resolves.toBe(0);
    expect(await checkEvents({ ticketId })).toHaveLength(1);
  });

  it('does not set the flag on a ticket that left review while GitHub was asked', async () => {
    const { ticketId } = await seedReviewTicket({ db, issueNumber: 12 });

    await db(DbTables.Tickets).where({ id: ticketId }).update({ stage: 'failed' });
    setAnswer({ issueNumber: 12, answer: 'failed' });

    await expect(refresh()).resolves.toBe(0);
    expect(await failedChecks({ ticketId })).toBe(false);
  });

  it('goes on to the other tickets when GitHub fails for one', async () => {
    const broken = await seedReviewTicket({ db, issueNumber: 12 });
    const other = await seedReviewTicket({ db, issueNumber: 13 });
    const logger = capturingLogger();

    setAnswer({ issueNumber: 12, answer: new Error('GitHub is down') });
    setAnswer({ issueNumber: 13, answer: 'failed' });

    await expect(refresh({ logger })).resolves.toBe(1);
    expect(await failedChecks({ ticketId: broken.ticketId })).toBe(false);
    expect(await failedChecks({ ticketId: other.ticketId })).toBe(true);
    expect(await checkEvents({ ticketId: broken.ticketId })).toEqual([]);
    expect(logger.errors).toHaveLength(1);
  });
});
