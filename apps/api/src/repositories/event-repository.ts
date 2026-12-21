import { EventTypeSchema } from '@agent-factory/contracts';
import type { EventType } from '@agent-factory/contracts';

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

// The newest event per ticket: DISTINCT ON keeps the first row of each ticket in this order.
export const findLatestByTicketIds = async ({
  db,
  ticketIds,
}: {
  db: DbExecutor;
  ticketIds: number[];
}): Promise<TicketEvent[]> => {
  const rows = await db<EventRow>(DbTables.Events)
    .distinctOn('ticket_id')
    .whereIn('ticket_id', ticketIds)
    .orderBy([
      { column: 'ticket_id' },
      { column: 'created_at', order: 'desc' },
      { column: 'id', order: 'desc' },
    ]);

  return rows.map((row) => reverseTransform({ row }));
};

// clock_timestamp() is the clock that stamped created_at, so an event still inside the settle
// window waits for a later read, which gives a slow transaction time to commit its older ids.
const SETTLED_SQL =
  "created_at <= clock_timestamp() - ?::double precision * interval '1 millisecond'";

export const findManyAfterId = async ({
  db,
  afterId,
  types,
  settledMs,
  limit,
}: {
  db: DbExecutor;
  afterId: number;
  types: EventType[];
  settledMs: number;
  limit: number;
}): Promise<TicketEvent[]> => {
  const rows = await db<EventRow>(DbTables.Events)
    .where('id', '>', afterId)
    .whereIn('type', types)
    .whereRaw(SETTLED_SQL, [settledMs])
    .orderBy('id')
    .limit(limit);

  return rows.map((row) => reverseTransform({ row }));
};

export const findLatestId = async ({ db }: { db: DbExecutor }): Promise<number | null> => {
  // max() of an int8 reaches us as a string, and as null on an empty table.
  const row = await db(DbTables.Events)
    .max({ latestId: 'id' })
    .first<{ latestId: number | string | null }>();
  const latestId = row?.latestId ?? null;

  return latestId === null ? null : Number(latestId);
};

export const findMany = async ({
  db,
  ticketId,
}: {
  db: DbExecutor;
  ticketId: number;
}): Promise<TicketEvent[]> => {
  const rows = await db<EventRow>(DbTables.Events)
    .where({ ticket_id: ticketId })
    .orderBy([{ column: 'created_at' }, { column: 'id' }]);

  return rows.map((row) => reverseTransform({ row }));
};
