import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import type { RunReview } from '../../src/entities/run.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { HEADLESS_WORKER, startHeadlessRun } from '../support/run-lease-fixtures.ts';

// Past int4: GitHub review ids are int8.
const REVIEW: RunReview = { id: 2_500_000_000, commit: 'a'.repeat(40) };
const OTHER_REVIEW: RunReview = { id: REVIEW.id + 1, commit: 'b'.repeat(40) };
const FIRST_COMMIT = 'c'.repeat(40);
const SECOND_COMMIT = 'd'.repeat(40);

describe('the review a run answers', () => {
  const db = useMigratedDatabase();

  // A ticket takes one active run at a time, so the first one is finished before the next.
  const finishedTicket = async () => {
    const { runId, ticketId } = await startHeadlessRun({ db });

    await db(DbTables.Runs).where({ id: runId }).update({ status: 'failed' });

    return { runId, ticketId };
  };

  const createRun = async ({ ticketId, review }: { ticketId: number; review?: RunReview }) => {
    const run = await runManager.createOneIfNoneActive({
      db,
      ticketId,
      agent: HEADLESS_AGENT_NAME,
      review,
    });

    return run!;
  };

  it('stores the review and reads it back', async () => {
    const { ticketId } = await finishedTicket();

    const created = await createRun({ ticketId, review: REVIEW });

    expect(created.review).toEqual(REVIEW);
    expect((await runManager.findOne({ db, runId: created.id }))?.review).toEqual(REVIEW);
  });

  it('a run without a review has review null', async () => {
    const { ticketId } = await finishedTicket();

    expect((await createRun({ ticketId })).review).toBeNull();
  });

  it('refuses a half-set review', async () => {
    const { runId } = await finishedTicket();

    await expect(
      db(DbTables.Runs).where({ id: runId }).update({ review_id: REVIEW.id }),
    ).rejects.toThrow('runs_review_complete');
  });

  it('returns only the commits pushed for that review', async () => {
    const { ticketId } = await finishedTicket();

    for (const [review, commit] of [
      [REVIEW, FIRST_COMMIT],
      [OTHER_REVIEW, SECOND_COMMIT],
    ] as const) {
      const { id: runId } = await createRun({ ticketId, review });

      await db(DbTables.Runs)
        .where({ id: runId })
        .update({ status: 'running', worker_id: HEADLESS_WORKER });
      await runManager.appendPushedCommit({ db, runId, workerId: HEADLESS_WORKER, commit });
      await db(DbTables.Runs).where({ id: runId }).update({ status: 'failed' });
    }

    expect(
      await runManager.findPushedCommitsForReview({ db, ticketId, reviewId: REVIEW.id }),
    ).toEqual([FIRST_COMMIT]);
  });
});
