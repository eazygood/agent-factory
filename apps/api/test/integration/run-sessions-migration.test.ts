import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const RUN_SESSIONS_MIGRATION = '20261216000001_run_sessions.ts';
const SESSION_COLUMNS = ['claim_count', 'pushed_commits', 'sessions_started', 'usage_incomplete'];
const NOT_NULL_VIOLATION = '23502';

type SessionRow = {
  sessions_started: number;
  claim_count: number;
  pushed_commits: string[];
  usage_incomplete: boolean;
};

describe('run sessions migration', () => {
  const db = useMigratedDatabase();

  const readSessionColumns = async (): Promise<string[]> => {
    const result = await db.raw<{ rows: { column_name: string }[] }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'runs' AND column_name = ANY(?)
       ORDER BY column_name`,
      [SESSION_COLUMNS],
    );

    return result.rows.map(({ column_name }) => column_name);
  };

  it('adds the session columns with their defaults', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const run = await db<SessionRow>(DbTables.Runs)
      .select('sessions_started', 'claim_count', 'pushed_commits', 'usage_incomplete')
      .first();

    expect(run).toEqual({
      sessions_started: 0,
      claim_count: 0,
      pushed_commits: [],
      usage_incomplete: false,
    });
    expect(await readSessionColumns()).toEqual(SESSION_COLUMNS);
  });

  it.each(SESSION_COLUMNS)('refuses to set %s to null', async (column) => {
    await intakeIssue({ db, intake: sampleIntake() });

    await expect(db(DbTables.Runs).update({ [column]: null })).rejects.toMatchObject({
      code: NOT_NULL_VIOLATION,
    });
  });

  it('drops the columns on the way down and brings them back on the way up', async () => {
    try {
      await db.migrate.down({ name: RUN_SESSIONS_MIGRATION });

      expect(await readSessionColumns()).toEqual([]);
    } finally {
      await db.migrate.latest();
    }

    expect(await readSessionColumns()).toEqual(SESSION_COLUMNS);
  });
});
