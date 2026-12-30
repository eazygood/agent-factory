import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { Run } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import { updateOwned } from './run-fenced-update.ts';
import type { Lease } from './run-fenced-update.ts';

// A commit already on the list stays on it once, so recording the one a retry reuses is safe. The
// fence is the same as for every owner write: null means this worker no longer owns the run.
export const appendPushedCommit = ({
  db,
  runId,
  workerId,
  commit,
}: Lease & { commit: string }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: {
      pushed_commits: db.raw(
        'CASE WHEN ?::text = ANY(pushed_commits) THEN pushed_commits ELSE array_append(pushed_commits, ?::text) END',
        [commit, commit],
      ),
    },
  });

// Every run of the ticket, so a commit a past run pushed still counts as the factory's.
export const findPushedCommitsForTicket = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<string[]> => {
  const rows = await db(DbTables.Runs)
    .where({ ticket_id: ticketId })
    .select<{ pushed_commits: string[] }[]>('pushed_commits');

  return rows.flatMap(({ pushed_commits: pushedCommits }) => pushedCommits);
};

// The ticket's review, conflict and check fix rounds.
export const findPushedCommitsForRounds = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<string[]> => {
  const rows = await db(DbTables.Runs)
    .where({ ticket_id: ticketId })
    .whereRaw('(review_id IS NOT NULL OR resolves_conflicts OR fixes_checks)')
    .select<{ pushed_commits: string[] }[]>('pushed_commits');

  return rows.flatMap(({ pushed_commits: pushedCommits }) => pushedCommits);
};

// Only the runs that answered this review, so what was pushed for it is told apart from the rest.
export const findPushedCommitsForReview = async ({
  db,
  ticketId,
  reviewId,
}: {
  db: DbExecutor;
  ticketId: number;
  reviewId: number;
}): Promise<string[]> => {
  const rows = await db(DbTables.Runs)
    .where({ ticket_id: ticketId, review_id: reviewId })
    .select<{ pushed_commits: string[] }[]>('pushed_commits');

  return rows.flatMap(({ pushed_commits: pushedCommits }) => pushedCommits);
};
