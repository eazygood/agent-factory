import { describe, expect, it } from 'vitest';

import { eventManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { insertEventRow, insertTicketId } from '../support/telegram-table-fixtures.ts';

const SETTLE_MS = 10_000;
const NO_SETTLE_MS = 0;
const SETTLED_AGE_MS = 60_000;
const READ_LIMIT = 50;
const NOTHING_READ_YET = 0;

describe('event reads after an id', () => {
  const db = useMigratedDatabase();

  const settledAt = () => new Date(Date.now() - SETTLED_AGE_MS);

  const findAfter = ({
    afterId = NOTHING_READ_YET,
    types = ['run_finished', 'pull_request_opened'],
    settledMs = NO_SETTLE_MS,
    limit = READ_LIMIT,
  }: {
    afterId?: number;
    types?: Parameters<typeof eventManager.findManyAfterId>[0]['types'];
    settledMs?: number;
    limit?: number;
  } = {}) => eventManager.findManyAfterId({ db, afterId, types, settledMs, limit });

  it('events after an id come in id order, filtered by type', async () => {
    const ticketId = await insertTicketId({ db });
    const before = await insertEventRow({ db, ticketId, type: 'run_finished' });
    const opened = await insertEventRow({ db, ticketId, type: 'pull_request_opened' });

    await insertEventRow({ db, ticketId, type: 'file_inspected' });

    const finished = await insertEventRow({ db, ticketId, type: 'run_finished' });

    const events = await findAfter({ afterId: before });

    expect(events.map((event) => event.id)).toEqual([opened, finished]);
    expect(events[0]).toMatchObject({ ticketId, type: 'pull_request_opened', simulated: false });
    expect(await findAfter({ afterId: before, limit: 1 })).toHaveLength(1);
    expect(await findAfter({ afterId: finished })).toEqual([]);
    expect(await findAfter({ types: [] })).toEqual([]);
  });

  it('an event newer than the settle window is left for the next read', async () => {
    const ticketId = await insertTicketId({ db });
    const settled = await insertEventRow({ db, ticketId, createdAt: settledAt() });
    const fresh = await insertEventRow({ db, ticketId });

    const firstRead = await findAfter({ settledMs: SETTLE_MS });

    expect(firstRead.map((event) => event.id)).toEqual([settled]);

    await db(DbTables.Events).where({ id: fresh }).update({ created_at: settledAt() });

    const nextRead = await findAfter({ afterId: settled, settledMs: SETTLE_MS });

    expect(nextRead.map((event) => event.id)).toEqual([fresh]);
  });

  it('findLatestId is null on an empty table', async () => {
    expect(await eventManager.findLatestId({ db })).toBeNull();

    const ticketId = await insertTicketId({ db });

    await insertEventRow({ db, ticketId });

    const latest = await insertEventRow({ db, ticketId, type: 'file_inspected' });

    expect(await eventManager.findLatestId({ db })).toBe(latest);
  });
});
