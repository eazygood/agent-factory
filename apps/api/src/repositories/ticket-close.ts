import type { TicketStage } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { DbTables } from './db-tables.ts';

const FAILED: TicketStage = 'failed';
const CLOSED: TicketStage = 'closed';

// The stage is the condition, in the same statement as the move, so a Close racing a retry that
// already queued the ticket matches no row. True only for the caller that moved it. The issue's
// flag stays as it is: it records what GitHub says, not what the dashboard did.
export const updateOneClosedFromFailed = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<boolean> => {
  const moved = await db(DbTables.Tickets)
    .where({ id: ticketId, stage: FAILED })
    .update({
      stage: CLOSED,
      has_merge_conflicts: false,
      has_failed_checks: false,
      updated_at: db.raw('clock_timestamp()'),
    })
    .returning('id');

  return moved.length > 0;
};
