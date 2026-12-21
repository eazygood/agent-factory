import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const BUDGETS_MIGRATION = '20261218000001_budgets.ts';
const CHECK_VIOLATION = '23514';
const CURRENCY_LENGTH = 3;
const SUPPORTED_CURRENCY = 'USD';
const UNSUPPORTED_CURRENCY = 'EUR';

type CurrencyColumn = {
  data_type: string;
  character_maximum_length: number;
  is_nullable: string;
};

describe('budgets migration, currency and cost', () => {
  const db = useMigratedDatabase();

  it.each([DbTables.Repos, DbTables.Runs])(
    'gives %s a not null three-letter currency that defaults to USD',
    async (table) => {
      const currency = await db('information_schema.columns')
        .where({ table_name: table, column_name: 'currency' })
        .first<CurrencyColumn>();

      expect(currency).toMatchObject({
        data_type: 'character',
        character_maximum_length: CURRENCY_LENGTH,
        is_nullable: 'NO',
      });

      await intakeIssue({ db, intake: sampleIntake() });

      expect(await db(table).pluck('currency')).toEqual([SUPPORTED_CURRENCY]);
    },
  );

  it.each([DbTables.Repos, DbTables.Runs])(
    'refuses a currency other than USD on %s',
    async (table) => {
      await intakeIssue({ db, intake: sampleIntake() });

      await expect(db(table).update({ currency: UNSUPPORTED_CURRENCY })).rejects.toMatchObject({
        code: CHECK_VIOLATION,
      });
    },
  );

  it('renames the usage cost column and gives the name back on the way down', async () => {
    const costColumns = async (): Promise<string[]> =>
      db('information_schema.columns')
        .where({ table_name: 'runs' })
        .whereIn('column_name', ['cost', 'cost_usd'])
        .pluck('column_name');

    expect(await costColumns()).toEqual(['cost']);

    try {
      await db.migrate.down({ name: BUDGETS_MIGRATION });

      expect(await costColumns()).toEqual(['cost_usd']);
    } finally {
      await db.migrate.latest();
    }

    expect(await costColumns()).toEqual(['cost']);
  });
});
