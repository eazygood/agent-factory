import type { TicketStage } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { DbTables } from './db-tables.ts';

export type IssueClosedChange = { previousStage: TicketStage; stage: TicketStage };

// A reopen only undoes a close the issue made: a ticket closed from the dashboard has the flag
// unset, so it stays closed. One UPDATE sets the flag and moves the stage, and the same statement reads the stage it left,
// so the row lock settles a webhook racing a failing run. The FOR UPDATE subquery is how the old
// stage comes back: RETURNING alone only sees the new row.
export const updateOneIssueClosed = async ({
  db,
  ticketId,
  issueClosed,
}: {
  db: DbExecutor;
  ticketId: number;
  issueClosed: boolean;
}): Promise<IssueClosedChange | null> => {
  const [from, to] = issueClosed ? ['failed', 'closed'] : ['closed', 'failed'];
  const result = await db.raw<{
    rows: { previous_stage: TicketStage; stage: TicketStage }[];
  }>(
    `UPDATE ?? AS t
        SET issue_closed = ?,
            stage = CASE WHEN old.stage = ? AND (old.issue_closed OR ?) THEN ? ELSE old.stage END,
            updated_at = clock_timestamp()
       FROM (SELECT id, stage, issue_closed FROM ?? WHERE id = ? FOR UPDATE) AS old
      WHERE t.id = old.id
  RETURNING old.stage AS previous_stage, t.stage AS stage`,
    [DbTables.Tickets, issueClosed, from, issueClosed, to, DbTables.Tickets, ticketId],
  );
  const [row] = result.rows;

  return row ? { previousStage: row.previous_stage, stage: row.stage } : null;
};
