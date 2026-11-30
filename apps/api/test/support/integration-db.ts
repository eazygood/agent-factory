import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach } from 'vitest';

import { createDatabase } from '../../src/adapters/postgres-adapter.ts';
import { loadConfig } from '../../src/config/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';

// Builds the schema from scratch, so a suite never inherits a migration state or rows.
export const migrateFresh = async ({ db }: { db: Knex }): Promise<void> => {
  await db.migrate.rollback(undefined, true);
  await db.migrate.latest();
};

// One statement empties every table and restarts the id sequences, so a test never sees a
// previous test's ids; CASCADE covers the foreign keys between them.
export const emptyTables = async ({ db }: { db: Knex }): Promise<void> => {
  const tables = [DbTables.Repos, DbTables.Tickets, DbTables.Runs, DbTables.Events].join(', ');

  await db.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
};

// The pool connects on first use, so the handle exists while the suite is being collected and
// tests can use it directly; the hooks migrate it before the first test and close it after.
export const useMigratedDatabase = (): Knex => {
  const db = createDatabase({ config: loadConfig({ env: process.env }) });

  beforeAll(() => migrateFresh({ db }));
  beforeEach(() => emptyTables({ db }));
  afterAll(() => db.destroy());

  return db;
};
