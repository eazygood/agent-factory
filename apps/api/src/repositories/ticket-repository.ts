import { TicketStageSchema } from '@agent-factory/contracts';
import type { TicketStage } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { NewTicket, Ticket, TicketSnapshot } from '../entities/ticket.ts';
import { DbTables } from './db-tables.ts';

type NewTicketRow = {
  repo_id: number;
  issue_number: number;
  title: string;
  body: string | null;
  labels: string[];
  stage: string;
};

type TicketRow = NewTicketRow & {
  id: number;
  created_at: Date;
  updated_at: Date;
};

const transform = ({ ticket }: { ticket: NewTicket }): NewTicketRow => ({
  repo_id: ticket.repoId,
  issue_number: ticket.issueNumber,
  title: ticket.title,
  body: ticket.body,
  labels: ticket.labels,
  stage: ticket.stage,
});

const reverseTransform = ({ row }: { row: TicketRow }): Ticket => ({
  id: row.id,
  repoId: row.repo_id,
  issueNumber: row.issue_number,
  title: row.title,
  body: row.body,
  labels: row.labels,
  stage: TicketStageSchema.parse(row.stage),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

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

export const findOne = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<Ticket | null> => {
  const row = await db<TicketRow>(DbTables.Tickets).where({ id: ticketId }).first();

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

  if (!onlyFromStage) {
    return { stage };
  }

  return { stage: db.raw('CASE WHEN stage = ? THEN ? ELSE stage END', [onlyFromStage, stage]) };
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
}): Promise<void> => {
  await db(DbTables.Tickets)
    .where({ id: ticketId })
    .update({
      ...stageChange({ db, stage, onlyFromStage }),
      ...(snapshot && { title: snapshot.title, body: snapshot.body }),
      ...(snapshot?.labels && { labels: snapshot.labels }),
      updated_at: db.raw('clock_timestamp()'),
    });
};

export const findMany = async ({
  db,
  repoId,
}: {
  db: DbExecutor;
  repoId: number | null;
}): Promise<Ticket[]> => {
  const query = db<TicketRow>(DbTables.Tickets).orderBy([
    { column: 'updated_at', order: 'desc' },
    { column: 'id', order: 'desc' },
  ]);
  const rows = await (repoId === null ? query : query.where({ repo_id: repoId }));

  return rows.map((row) => reverseTransform({ row }));
};
