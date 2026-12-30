import type { TicketStage } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { DbTables } from './db-tables.ts';

const WAITING_FOR_REVIEW: TicketStage = 'review';

// Conflicts and failed checks are facts about the pull request the ticket was in review with, so
// every move into or out of a stage starts clean. A guarded move that finds another stage does
// not move, and keeps the flags with the stage they still describe.
export const reviewFlagsChange = ({
  db,
  stage,
  onlyFromStage,
}: {
  db: DbExecutor;
  stage?: TicketStage;
  onlyFromStage?: TicketStage;
}) => {
  if (!stage) {
    return {};
  }

  if (!onlyFromStage) {
    return { has_merge_conflicts: false, has_failed_checks: false };
  }

  const keepOutsideStage = (column: string) =>
    db.raw(`CASE WHEN stage = ? THEN false ELSE ${column} END`, [onlyFromStage]);

  return {
    has_merge_conflicts: keepOutsideStage('has_merge_conflicts'),
    has_failed_checks: keepOutsideStage('has_failed_checks'),
  };
};

const updateOneFlag = async ({
  db,
  ticketId,
  column,
  value,
}: {
  db: DbExecutor;
  ticketId: number;
  column: 'has_merge_conflicts' | 'has_failed_checks';
  value: boolean;
}): Promise<boolean> => {
  const changed = await db(DbTables.Tickets)
    .where({ id: ticketId, stage: WAITING_FOR_REVIEW })
    .whereNot({ [column]: value })
    .update({ [column]: value })
    .returning('id');

  return changed.length > 0;
};

// True only for the caller that changed the value, so exactly one of several workers looking at
// the same pull request goes on to record the event. A ticket outside review is left alone: its
// pull request is no longer waiting on anyone.
export const updateOneMergeConflicts = ({
  db,
  ticketId,
  hasMergeConflicts,
}: {
  db: DbExecutor;
  ticketId: number;
  hasMergeConflicts: boolean;
}): Promise<boolean> =>
  updateOneFlag({ db, ticketId, column: 'has_merge_conflicts', value: hasMergeConflicts });

export const updateOneFailedChecks = ({
  db,
  ticketId,
  hasFailedChecks,
}: {
  db: DbExecutor;
  ticketId: number;
  hasFailedChecks: boolean;
}): Promise<boolean> =>
  updateOneFlag({ db, ticketId, column: 'has_failed_checks', value: hasFailedChecks });
