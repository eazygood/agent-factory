import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const BUDGETS_MIGRATION = '20261218000001_budgets.ts';
const CHECK_VIOLATION = '23514';
const MONEY_PRECISION = 12;
const MONEY_SCALE = 6;
const MONTH_LENGTH = 7;
const FIRST_RUN_ID = 1;
const SMALL_AMOUNT_USD = 0.25;
const NEGATIVE_AMOUNT_USD = -0.01;
const MONTH = '2026-12';

const REPO_COLUMNS = [
  'budget_month',
  'budget_reserved_usd',
  'budget_spent_usd',
  'monthly_budget_usd',
  'run_cap_usd',
];
const RUN_COLUMNS = [
  'budget_charged_usd',
  'budget_limited_by',
  'budget_reserved_month',
  'budget_reserved_usd',
  'run_cap_usd',
];

type ColumnInfo = {
  table_name: string;
  column_name: string;
  data_type: string;
  is_nullable: string;
  numeric_precision: number | null;
  numeric_scale: number | null;
  character_maximum_length: number | null;
};

describe('budgets migration', () => {
  const db = useMigratedDatabase();

  const readColumns = async (): Promise<ColumnInfo[]> => {
    const result = await db.raw<{ rows: ColumnInfo[] }>(
      `SELECT table_name, column_name, data_type, is_nullable, numeric_precision, numeric_scale,
         character_maximum_length
       FROM information_schema.columns
       WHERE (table_name = 'repos' AND column_name = ANY(?))
         OR (table_name = 'runs' AND column_name = ANY(?))
       ORDER BY table_name, column_name`,
      [REPO_COLUMNS, RUN_COLUMNS],
    );

    return result.rows;
  };

  const namesOf = ({ columns, table }: { columns: ColumnInfo[]; table: string }): string[] =>
    columns.filter((column) => column.table_name === table).map(({ column_name }) => column_name);

  it('gives a new repo and a new run the budget defaults', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const [repo] = await repoManager.findMany({ db });
    const run = await runManager.findOne({ db, runId: FIRST_RUN_ID });

    expect(repo).toMatchObject({
      runCapUsd: null,
      monthlyBudgetUsd: null,
      budgetMonth: null,
      budgetSpentUsd: 0,
      budgetReservedUsd: 0,
    });
    expect(run?.budget).toEqual({ capUsd: null, chargedUsd: 0, reservation: null });
  });

  it('adds the columns to the right tables, sized like runs.cost_usd', async () => {
    const columns = await readColumns();
    const money = columns.filter(({ column_name }) => column_name.endsWith('_usd'));
    const months = columns.filter(({ column_name }) => column_name.endsWith('_month'));

    expect(namesOf({ columns, table: 'repos' })).toEqual(REPO_COLUMNS);
    expect(namesOf({ columns, table: 'runs' })).toEqual(RUN_COLUMNS);

    for (const column of money) {
      expect(column).toMatchObject({
        data_type: 'numeric',
        numeric_precision: MONEY_PRECISION,
        numeric_scale: MONEY_SCALE,
      });
    }

    for (const column of months) {
      expect(column).toMatchObject({
        data_type: 'character',
        character_maximum_length: MONTH_LENGTH,
        is_nullable: 'YES',
      });
    }
  });

  it.each([
    { table: DbTables.Repos, column: 'budget_spent_usd', value: NEGATIVE_AMOUNT_USD },
    { table: DbTables.Repos, column: 'budget_reserved_usd', value: NEGATIVE_AMOUNT_USD },
    { table: DbTables.Runs, column: 'budget_charged_usd', value: NEGATIVE_AMOUNT_USD },
    { table: DbTables.Runs, column: 'budget_reserved_usd', value: NEGATIVE_AMOUNT_USD },
    { table: DbTables.Repos, column: 'run_cap_usd', value: 0 },
    { table: DbTables.Repos, column: 'monthly_budget_usd', value: 0 },
    { table: DbTables.Runs, column: 'run_cap_usd', value: NEGATIVE_AMOUNT_USD },
  ])('refuses $value in $column on $table', async ({ table, column, value }) => {
    await intakeIssue({ db, intake: sampleIntake() });

    await expect(db(table).update({ [column]: value })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
  });

  it('refuses a limit other than run_cap or repo_budget', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    await expect(
      db(DbTables.Runs).update({
        budget_reserved_usd: SMALL_AMOUNT_USD,
        budget_reserved_month: MONTH,
        budget_limited_by: 'other',
      }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
  });

  it('keeps the three reservation columns all null or all set', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    await expect(
      db(DbTables.Runs).update({ budget_reserved_usd: SMALL_AMOUNT_USD }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(
      db(DbTables.Runs).update({ budget_limited_by: 'run_cap', budget_reserved_month: MONTH }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });

    await db(DbTables.Runs).update({
      budget_reserved_usd: SMALL_AMOUNT_USD,
      budget_reserved_month: MONTH,
      budget_limited_by: 'repo_budget',
    });

    expect((await runManager.findOne({ db, runId: FIRST_RUN_ID }))?.budget.reservation).toEqual({
      reservedUsd: SMALL_AMOUNT_USD,
      month: MONTH,
      limitedBy: 'repo_budget',
    });
  });

  it('reads the decimals back as numbers', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    await db(DbTables.Repos).update({
      run_cap_usd: '1.500000',
      monthly_budget_usd: '25',
      budget_month: MONTH,
      budget_spent_usd: '3.2',
      budget_reserved_usd: SMALL_AMOUNT_USD,
    });
    await db(DbTables.Runs).update({ run_cap_usd: '1.5', budget_charged_usd: '0.43' });

    const [repo] = await repoManager.findMany({ db });
    const run = await runManager.findOne({ db, runId: FIRST_RUN_ID });

    expect(repo).toMatchObject({
      runCapUsd: 1.5,
      monthlyBudgetUsd: 25,
      budgetMonth: MONTH,
      budgetSpentUsd: 3.2,
      budgetReservedUsd: SMALL_AMOUNT_USD,
    });
    expect(run?.budget).toEqual({ capUsd: 1.5, chargedUsd: 0.43, reservation: null });
  });

  it('drops every column on the way down and brings them back on the way up', async () => {
    try {
      await db.migrate.down({ name: BUDGETS_MIGRATION });

      expect(await readColumns()).toEqual([]);
    } finally {
      await db.migrate.latest();
    }

    const columns = await readColumns();

    expect(namesOf({ columns, table: 'repos' })).toEqual(REPO_COLUMNS);
    expect(namesOf({ columns, table: 'runs' })).toEqual(RUN_COLUMNS);
  });
});
