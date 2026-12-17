import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { NewTicket, Ticket } from '../entities/ticket.ts';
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

export const findOne = ({ db, ticketId }: { db: Knex; ticketId: number }): Promise<Ticket | null> =>
  ticketRepository.findOne({ db, ticketId });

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
  snapshot?: Pick<Ticket, 'title' | 'body' | 'labels'>;
}): Promise<void> => ticketRepository.updateOne({ db, ticketId, stage, onlyFromStage, snapshot });

export const findMany = ({ db, repoId }: { db: Knex; repoId: number | null }): Promise<Ticket[]> =>
  ticketRepository.findMany({ db, repoId });
