import type { Knex } from 'knex';
import { afterAll, beforeAll, beforeEach } from 'vitest';

import { createDatabase } from '../../src/adapters/postgres-adapter.ts';
import { loadConfig } from '../../src/config/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';

// One statement empties every table and restarts the id sequences, so a test never sees a
// previous test's ids; CASCADE covers the foreign keys between them.
export const emptyTables = async ({ db }: { db: Knex }): Promise<void> => {
  const tables = Object.values(DbTables).join(', ');

  await db.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
};

// A new database, or one left at an older migration, lacks some of the tables.
export const emptyExistingTables = async ({ db }: { db: Knex }): Promise<void> => {
  const tables = Object.values(DbTables);
  const exists = await Promise.all(tables.map((table) => db.schema.hasTable(table)));
  const existing = tables.filter((_, index) => exists[index]);

  if (existing.length === 0) {
    return;
  }

  await db.raw(`TRUNCATE ${existing.join(', ')} RESTART IDENTITY CASCADE`);
};

// Builds the schema from scratch, so a suite never inherits a migration state or rows. The rows
// go first: the event types migration refuses to step down past the events a suite left behind.
export const migrateFresh = async ({ db }: { db: Knex }): Promise<void> => {
  await emptyExistingTables({ db });
  await db.migrate.rollback(undefined, true);
  await db.migrate.latest();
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
