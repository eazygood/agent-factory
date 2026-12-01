import type { Knex } from 'knex';

import type { NewTicketEvent, TicketEvent } from '../entities/event.ts';
import * as eventRepository from '../repositories/event-repository.ts';

// The one way other managers reach events, so the table has a single owner even
// while every call only passes through.
export const createOne = ({
  db,
  event,
}: {
  db: Knex;
  event: NewTicketEvent;
}): Promise<TicketEvent> => eventRepository.createOne({ db, event });

export const findLatestByTicketIds = ({
  db,
  ticketIds,
}: {
  db: Knex;
  ticketIds: number[];
}): Promise<TicketEvent[]> => eventRepository.findLatestByTicketIds({ db, ticketIds });

export const findMany = ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<TicketEvent[]> => eventRepository.findMany({ db, ticketId });
