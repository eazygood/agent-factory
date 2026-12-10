import type { EventType } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { DbTables } from '../../src/repositories/db-tables.ts';

type Table = (typeof DbTables)[keyof typeof DbTables];

// pg returns count() as a string.
export const countRows = async ({ db, table }: { db: Knex; table: Table }): Promise<number> => {
  const row = await db(table).count({ total: '*' }).first<{ total: string }>();

  return Number(row?.total ?? 0);
};

// Every table's count by name, so a test can prove a refused request wrote nothing anywhere.
export const countAllTables = async ({ db }: { db: Knex }): Promise<Record<Table, number>> => {
  const tables = Object.values(DbTables);
  const counts = await Promise.all(tables.map((table) => countRows({ db, table })));

  return Object.fromEntries(tables.map((table, index) => [table, counts[index]])) as Record<
    Table,
    number
  >;
};

export const eventTypesOf = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<EventType[]> => {
  const rows = await db(DbTables.Events)
    .where({ ticket_id: ticketId })
    .orderBy([{ column: 'created_at' }, { column: 'id' }])
    .select<{ type: EventType }[]>('type');

  return rows.map((row) => row.type);
};

export const countEvents = async ({ db, type }: { db: Knex; type: EventType }): Promise<number> => {
  const row = await db(DbTables.Events)
    .where({ type })
    .count({ total: '*' })
    .first<{ total: string }>();

  return Number(row?.total ?? 0);
};
