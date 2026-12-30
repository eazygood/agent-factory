import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { NewTicket, Ticket, TicketSnapshot } from '../entities/ticket.ts';
import type { IssueClosedChange } from '../repositories/ticket-repository.ts';
import * as ticketRepository from '../repositories/ticket-repository.ts';

// The one way other managers reach tickets, so the table has a single owner even
// while every call only passes through.
export const createOne = ({
  db,
  ticket,
}: {
  db: Knex;
  ticket: NewTicket;
}): Promise<Ticket | null> => ticketRepository.createOne({ db, ticket });

export const findOne = ({
  db,
  ticketId,
  forUpdate,
}: {
  db: Knex;
  ticketId: number;
  forUpdate?: boolean;
}): Promise<Ticket | null> => ticketRepository.findOne({ db, ticketId, forUpdate });

export const findOneByIssue = ({
  db,
  repoId,
  issueNumber,
}: {
  db: Knex;
  repoId: number;
  issueNumber: number;
}): Promise<Ticket | null> => ticketRepository.findOneByIssue({ db, repoId, issueNumber });

export const updateOne = ({
  db,
  ticketId,
  stage,
  onlyFromStage,
  snapshot,
}: {
  db: Knex;
  ticketId: number;
  stage?: TicketStage;
  onlyFromStage?: TicketStage;
  snapshot?: TicketSnapshot;
}): Promise<TicketStage | null> =>
  ticketRepository.updateOne({ db, ticketId, stage, onlyFromStage, snapshot });

export const updateOneIssueClosed = ({
  db,
  ticketId,
  issueClosed,
}: {
  db: Knex;
  ticketId: number;
  issueClosed: boolean;
}): Promise<IssueClosedChange | null> =>
  ticketRepository.updateOneIssueClosed({ db, ticketId, issueClosed });

export const findMany = ({ db, repoId }: { db: Knex; repoId: number | null }): Promise<Ticket[]> =>
  ticketRepository.findMany({ db, repoId });

export const updateOneMergeConflicts = ({
  db,
  ticketId,
  hasMergeConflicts,
}: {
  db: Knex;
  ticketId: number;
  hasMergeConflicts: boolean;
}): Promise<boolean> =>
  ticketRepository.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts });

export const updateOneFailedChecks = ({
  db,
  ticketId,
  hasFailedChecks,
}: {
  db: Knex;
  ticketId: number;
  hasFailedChecks: boolean;
}): Promise<boolean> => ticketRepository.updateOneFailedChecks({ db, ticketId, hasFailedChecks });

export const findManyByStage = ({
  db,
  stage,
}: {
  db: Knex;
  stage: TicketStage;
}): Promise<Ticket[]> => ticketRepository.findManyByStage({ db, stage });

export const updateOneClosedFromFailed = ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<boolean> => ticketRepository.updateOneClosedFromFailed({ db, ticketId });
