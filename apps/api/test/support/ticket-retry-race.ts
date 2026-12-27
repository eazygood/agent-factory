import type { Knex } from 'knex';

import type { RetryResult } from '../../src/entities/ticket-retry.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';

const POLL_INTERVAL_MS = 10;
const BLOCKED_TIMEOUT_MS = 5_000;
const CONCURRENT_RETRIES = 2;

// Counts the queries of this database that are waiting on a lock.
const countBlockedQueries = async ({ db }: { db: Knex }): Promise<number> => {
  const result = await db.raw<{ rows: { blocked: number }[] }>(
    `SELECT count(*)::int AS blocked FROM pg_stat_activity
     WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  );

  return result.rows[0]?.blocked ?? 0;
};

const waitUntilBothBlocked = async ({ db }: { db: Knex }): Promise<void> => {
  const deadline = Date.now() + BLOCKED_TIMEOUT_MS;

  while ((await countBlockedQueries({ db })) < CONCURRENT_RETRIES) {
    if (Date.now() > deadline) {
      throw new Error('The retries never both blocked');
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
};

// Two retries in flight together: the table lock holds the first one's run insert back until the
// second waits on the ticket row the first has locked.
export const retryTwiceWhileBothAreInFlight = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<RetryResult[]> => {
  const lock = await db.transaction();

  try {
    await lock.raw('LOCK TABLE runs IN SHARE ROW EXCLUSIVE MODE');
    const retries = Promise.all(
      Array.from({ length: CONCURRENT_RETRIES }, () =>
        retryFailedTicket({ db, ticketId, source: 'dashboard' }),
      ),
    );

    await waitUntilBothBlocked({ db });
    await lock.commit();

    return await retries;
  } finally {
    if (!lock.isCompleted()) {
      await lock.rollback();
    }
  }
};
