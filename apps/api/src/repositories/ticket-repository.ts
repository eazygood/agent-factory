import type { TicketStage } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { NewTicket, Ticket, TicketSnapshot } from '../entities/ticket.ts';
import { DbTables } from './db-tables.ts';
import { reverseTransform, transform } from './ticket-row.ts';
import type { TicketRow } from './ticket-row.ts';
// Split off to keep this file under the line limit.
export { updateOneIssueClosed, type IssueClosedChange } from './ticket-issue-closed.ts';
export { updateOneClosedFromFailed } from './ticket-close.ts';

const WAITING_FOR_REVIEW: TicketStage = 'review';

// Null means the unique (repo_id, issue_number) already holds a ticket: the constraint
// decides, so no caller reads first and writes second.
export const createOne = async ({
  db,
  ticket,
}: {
  db: DbExecutor;
  ticket: NewTicket;
}): Promise<Ticket | null> => {
  const [row] = await db(DbTables.Tickets)
    .insert(transform({ ticket }))
    .onConflict(['repo_id', 'issue_number'])
    .ignore()
    .returning<TicketRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

// With `forUpdate` the row stays locked to the end of the transaction, so a close arriving
// meanwhile waits and then sees the stage this caller moved the ticket to.
export const findOne = async ({
  db,
  ticketId,
  forUpdate = false,
}: {
  db: DbExecutor;
  ticketId: number;
  forUpdate?: boolean;
}): Promise<Ticket | null> => {
  const query = db<TicketRow>(DbTables.Tickets).where({ id: ticketId });
  const row = await (forUpdate ? query.forUpdate() : query).first();

  return row ? reverseTransform({ row }) : null;
};

export const findOneByIssue = async ({
  db,
  repoId,
  issueNumber,
}: {
  db: DbExecutor;
  repoId: number;
  issueNumber: number;
}): Promise<Ticket | null> => {
  const row = await db<TicketRow>(DbTables.Tickets)
    .where({ repo_id: repoId, issue_number: issueNumber })
    .first();

  return row ? reverseTransform({ row }) : null;
};

// With `onlyFromStage` the move is decided in the same statement that bumps the ticket, so a
// stage someone else set in between is never overwritten, and the bump still lands.
const stageChange = ({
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

  // The one place a failure becomes a close: the same UPDATE that moves the stage reads the flag,
  // so a webhook racing a failing run is settled by the row lock.
  const target =
    stage === 'failed'
      ? db.raw("CASE WHEN issue_closed THEN 'closed' ELSE 'failed' END")
      : db.raw('?', [stage]);

  if (!onlyFromStage) {
    return { stage: target };
  }

  return { stage: db.raw('CASE WHEN stage = ? THEN ? ELSE stage END', [onlyFromStage, target]) };
};

// Conflicts are a fact about the pull request the ticket was in review with, so every move into
// or out of a stage starts clean. A guarded move that finds another stage does not move, and
// keeps the flag with the stage it still describes.
const mergeConflictsChange = ({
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
    return { has_merge_conflicts: false };
  }

  return {
    has_merge_conflicts: db.raw('CASE WHEN stage = ? THEN false ELSE has_merge_conflicts END', [
      onlyFromStage,
    ]),
  };
};

// clock_timestamp(), not now(): inside a transaction now() is frozen at its start, which
// would leave updated_at behind the events written after it.
export const updateOne = async ({
  db,
  ticketId,
  stage,
  onlyFromStage,
  snapshot,
}: {
  db: DbExecutor;
  ticketId: number;
  stage?: TicketStage;
  onlyFromStage?: TicketStage;
  snapshot?: TicketSnapshot;
}): Promise<TicketStage | null> => {
  const [row] = await db(DbTables.Tickets)
    .where({ id: ticketId })
    .update({
      ...stageChange({ db, stage, onlyFromStage }),
      ...mergeConflictsChange({ db, stage, onlyFromStage }),
      ...(snapshot && { title: snapshot.title, body: snapshot.body }),
      ...(snapshot?.labels && { labels: snapshot.labels }),
      updated_at: db.raw('clock_timestamp()'),
    })
    .returning<{ stage: TicketStage }[]>('stage');

  return row?.stage ?? null;
};

export const findMany = async ({
  db,
  repoId,
}: {
  db: DbExecutor;
  repoId: number | null;
}): Promise<Ticket[]> => {
  // A closed ticket has left the board; its page still opens by id.
  const query = db<TicketRow>(DbTables.Tickets)
    .whereNot({ stage: 'closed' satisfies TicketStage })
    .orderBy([
      { column: 'updated_at', order: 'desc' },
      { column: 'id', order: 'desc' },
    ]);
  const rows = await (repoId === null ? query : query.where({ repo_id: repoId }));

  return rows.map((row) => reverseTransform({ row }));
};

// True only for the caller that changed the value, so exactly one of several workers looking at
// the same pull request goes on to record the event. A ticket outside review is left alone: its
// pull request is no longer waiting on anyone.
export const updateOneMergeConflicts = async ({
  db,
  ticketId,
  hasMergeConflicts,
}: {
  db: DbExecutor;
  ticketId: number;
  hasMergeConflicts: boolean;
}): Promise<boolean> => {
  const changed = await db(DbTables.Tickets)
    .where({ id: ticketId, stage: WAITING_FOR_REVIEW })
    .whereNot({ has_merge_conflicts: hasMergeConflicts })
    .update({ has_merge_conflicts: hasMergeConflicts })
    .returning('id');

  return changed.length > 0;
};

export const findManyByStage = async ({
  db,
  stage,
}: {
  db: DbExecutor;
  stage: TicketStage;
}): Promise<Ticket[]> => {
  const rows = await db<TicketRow>(DbTables.Tickets).where({ stage }).orderBy('id');

  return rows.map((row) => reverseTransform({ row }));
};
