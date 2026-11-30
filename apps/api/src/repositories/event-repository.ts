import { EventTypeSchema } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { NewTicketEvent, TicketEvent } from '../entities/event.ts';
import { DbTables } from './db-tables.ts';

type NewEventRow = {
  ticket_id: number;
  run_id: number | null;
  actor: string;
  type: string;
  message: string;
  simulated: boolean;
  payload: Record<string, unknown> | null;
};

type EventRow = NewEventRow & {
  // int8 (bigIncrements) reaches us as a string.
  id: number | string;
  created_at: Date;
};

const transform = ({ event }: { event: NewTicketEvent }): NewEventRow => ({
  ticket_id: event.ticketId,
  run_id: event.runId,
  actor: event.actor,
  type: event.type,
  message: event.message,
  simulated: event.simulated,
  payload: event.payload,
});

const reverseTransform = ({ row }: { row: EventRow }): TicketEvent => ({
  id: Number(row.id),
  ticketId: row.ticket_id,
  runId: row.run_id,
  actor: row.actor,
  type: EventTypeSchema.parse(row.type),
  message: row.message,
  simulated: row.simulated,
  payload: row.payload,
  createdAt: row.created_at,
});

// Events are append-only, so this is the only write. created_at comes from the column
// default, clock_timestamp(), which keeps the timeline order inside one transaction.
export const createOne = async ({
  db,
  event,
}: {
  db: DbExecutor;
  event: NewTicketEvent;
}): Promise<TicketEvent> => {
  const [row] = await db(DbTables.Events).insert(transform({ event })).returning<EventRow[]>('*');

  return reverseTransform({ row: row! });
};
