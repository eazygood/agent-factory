import type { EventType } from '@agent-factory/contracts';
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

// Events with an id above `afterId`, oldest first, that are at least `settledMs` old.
export const findManyAfterId = ({
  db,
  afterId,
  types,
  settledMs,
  limit,
}: {
  db: Knex;
  afterId: number;
  types: EventType[];
  settledMs: number;
  limit: number;
}): Promise<TicketEvent[]> =>
  eventRepository.findManyAfterId({ db, afterId, types, settledMs, limit });

// Null on an empty table. The newest event of any type, settled or not.
export const findLatestId = ({ db }: { db: Knex }): Promise<number | null> =>
  eventRepository.findLatestId({ db });
