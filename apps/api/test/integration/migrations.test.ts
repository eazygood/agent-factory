import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDatabase } from '../../src/adapters/postgres-adapter.ts';
import { loadConfig } from '../../src/config/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { emptyTables } from '../support/integration-db.ts';

const UNIQUE_VIOLATION = '23505';
const PG_SLEEP_SECONDS = 0.01;

type InsertedEvent = { created_at: Date };

describe('core schema migration', () => {
  let db: Knex;

  beforeAll(async () => {
    db = createDatabase({ config: loadConfig({ env: process.env }) });
    await db.migrate.rollback(undefined, true);
  });

  afterAll(async () => {
    await db.migrate.latest();
    await db.destroy();
  });

  const insertRepo = async (): Promise<number> => {
    const [repo] = await db(DbTables.Repos)
      .insert({ github_id: 1, owner: 'o', name: 'n' })
      .returning<{ id: number }[]>('id');

    return repo!.id;
  };

  it('creates the four tables from scratch', async () => {
    await db.migrate.latest();

    for (const table of Object.values(DbTables)) {
      expect(await db.schema.hasTable(table)).toBe(true);
    }
  });

  describe('constraints', () => {
    beforeEach(async () => {
      await db.migrate.latest();
      await emptyTables({ db });
    });

    it('refuses a second ticket for the same repo and issue number', async () => {
      const repoId = await insertRepo();
      const ticket = { repo_id: repoId, issue_number: 7, title: 't', stage: 'queued' };

      await db(DbTables.Tickets).insert(ticket);

      await expect(db(DbTables.Tickets).insert(ticket)).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });

    it('refuses a second repo with the same github id', async () => {
      await insertRepo();

      const repo = { github_id: 1, owner: 'o', name: 'n' };

      await expect(db(DbTables.Repos).insert(repo)).rejects.toMatchObject({
        code: UNIQUE_VIOLATION,
      });
    });

    it('stamps each event with its own insert time, even inside one transaction', async () => {
      const repoId = await insertRepo();
      const [ticket] = await db(DbTables.Tickets)
        .insert({ repo_id: repoId, issue_number: 7, title: 't', stage: 'queued' })
        .returning<{ id: number }[]>('id');
      const event = { ticket_id: ticket!.id, actor: 'a', type: 'ticket_created', message: 'm' };

      const [eventA, eventB] = await db.transaction(async (trx) => {
        const [first] = await trx(DbTables.Events)
          .insert({ ...event, simulated: false })
          .returning<InsertedEvent[]>('created_at');

        await trx.raw('select pg_sleep(?)', [PG_SLEEP_SECONDS]);

        const [second] = await trx(DbTables.Events)
          .insert({ ...event, simulated: false })
          .returning<InsertedEvent[]>('created_at');

        return [first!, second!];
      });

      expect(eventB.created_at.getTime()).toBeGreaterThan(eventA.created_at.getTime());
    });
  });

  it('rolls back and re-applies cleanly', async () => {
    await db.migrate.rollback(undefined, true);

    for (const table of Object.values(DbTables)) {
      expect(await db.schema.hasTable(table)).toBe(false);
    }

    await db.migrate.latest();

    for (const table of Object.values(DbTables)) {
      expect(await db.schema.hasTable(table)).toBe(true);
    }
  });
});
