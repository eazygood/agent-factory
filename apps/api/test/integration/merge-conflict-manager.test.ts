import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { WORKER } from '../support/github-run-fixtures.ts';
import {
  CLEARED_MESSAGE,
  CONFLICTED_MESSAGE,
  pullRequestNumberOf,
} from '../support/merge-conflict-fixtures.ts';
import { FETCH_STATUS, useMergeConflictHarness } from '../support/merge-conflict-harness.ts';

describe('merge conflict manager', () => {
  const { db, statuses, currentFake, seedReviewTicket, refresh, hasConflicts, conflictEvents } =
    useMergeConflictHarness();

  it('flags a ticket whose pull request conflicts and records one fixed event', async () => {
    const { ticketId, runId } = await seedReviewTicket({ issueNumber: 12 });

    statuses.set(pullRequestNumberOf({ issueNumber: 12 }), 'conflicting');

    await expect(refresh()).resolves.toBe(1);
    expect(await hasConflicts({ ticketId })).toBe(true);
    expect(await conflictEvents({ ticketId })).toEqual([
      {
        type: 'pull_request_conflicted',
        message: CONFLICTED_MESSAGE,
        actor: WORKER,
        simulated: false,
        payload: { pullRequestNumber: pullRequestNumberOf({ issueNumber: 12 }) },
      },
    ]);
    await expect(
      db(DbTables.Events).where({ ticket_id: ticketId, type: 'pull_request_conflicted' }).first(),
    ).resolves.toMatchObject({ run_id: runId });
  });

  it('records the event once however many ticks see the conflict', async () => {
    const { ticketId } = await seedReviewTicket({ issueNumber: 12 });

    statuses.set(pullRequestNumberOf({ issueNumber: 12 }), 'conflicting');
    await refresh();

    await expect(refresh()).resolves.toBe(0);
    await expect(refresh()).resolves.toBe(0);
    expect(await conflictEvents({ ticketId })).toHaveLength(1);
  });

  it('clears the flag and records one fixed event once the pull request merges cleanly', async () => {
    const { ticketId } = await seedReviewTicket({ issueNumber: 12 });
    const number = pullRequestNumberOf({ issueNumber: 12 });

    statuses.set(number, 'conflicting');
    await refresh();
    statuses.set(number, 'mergeable');

    await expect(refresh()).resolves.toBe(1);
    await expect(refresh()).resolves.toBe(0);
    expect(await hasConflicts({ ticketId })).toBe(false);
    expect((await conflictEvents({ ticketId })).map(({ message }) => message)).toEqual([
      CONFLICTED_MESSAGE,
      CLEARED_MESSAGE,
    ]);
  });

  it('records nothing for a pull request that never conflicted', async () => {
    const { ticketId } = await seedReviewTicket({ issueNumber: 12 });

    await expect(refresh()).resolves.toBe(0);
    expect(await conflictEvents({ ticketId })).toEqual([]);
  });

  it.each(['unknown', 'closed'] as const)(
    'leaves a flagged ticket alone while GitHub says %s',
    async (status) => {
      const { ticketId } = await seedReviewTicket({ issueNumber: 12 });
      const number = pullRequestNumberOf({ issueNumber: 12 });

      statuses.set(number, 'conflicting');
      await refresh();
      statuses.set(number, status);

      await expect(refresh()).resolves.toBe(0);
      expect(await hasConflicts({ ticketId })).toBe(true);
      expect(await conflictEvents({ ticketId })).toHaveLength(1);
    },
  );

  it('asks GitHub only about tickets in review whose latest run holds a pull request', async () => {
    const waiting = await seedReviewTicket({ issueNumber: 12 });
    const failed = await seedReviewTicket({ issueNumber: 13 });

    await seedReviewTicket({ issueNumber: 14, pullRequestNumber: null });
    await db(DbTables.Tickets).where({ id: failed.ticketId }).update({ stage: 'failed' });

    await refresh();

    expect(currentFake().inputsOf(FETCH_STATUS)).toEqual([
      expect.objectContaining({ number: pullRequestNumberOf({ issueNumber: 12 }) }),
    ]);
    expect(await hasConflicts({ ticketId: waiting.ticketId })).toBe(false);
  });
});
