import { describe, expect, it } from 'vitest';

import { useMigratedDatabase } from '../support/integration-db.ts';

const RUN_USAGE_MIGRATION = '20261214000001_run_usage.ts';
// Renames the cost column, so it has to be undone before this one is.
const BUDGETS_MIGRATION = '20261218000001_budgets.ts';
const COST_PRECISION = 12;
const COST_SCALE = 6;
const BILLING_LENGTH = 16;
const BIGINT_PRECISION = 64;

const BIGINT = 'bigint';
const INTEGER = 'integer';
const TIMESTAMPTZ = 'timestamp with time zone';

const USAGE_COLUMNS: Record<string, string> = {
  input_tokens: BIGINT,
  output_tokens: BIGINT,
  cache_write_5m_tokens: BIGINT,
  cache_write_1h_tokens: BIGINT,
  cache_read_tokens: BIGINT,
  model_calls: INTEGER,
  unknown_calls: INTEGER,
  models: 'ARRAY',
  cost: 'numeric',
  billing: 'character varying',
  agent_started_at: TIMESTAMPTZ,
  usage_updated_at: TIMESTAMPTZ,
  usage_final_at: TIMESTAMPTZ,
};

type ColumnInfo = {
  column_name: string;
  data_type: string;
  is_nullable: string;
  udt_name: string;
  numeric_precision: number | null;
  numeric_scale: number | null;
  character_maximum_length: number | null;
};

describe('run usage migration', () => {
  const db = useMigratedDatabase();

  const readColumns = async (): Promise<ColumnInfo[]> => {
    const result = await db.raw<{ rows: ColumnInfo[] }>(
      `SELECT column_name, data_type, is_nullable, udt_name, numeric_precision, numeric_scale,
         character_maximum_length
       FROM information_schema.columns
       WHERE table_name = 'runs' AND column_name = ANY(?)
       ORDER BY column_name`,
      [Object.keys(USAGE_COLUMNS)],
    );

    return result.rows;
  };

  it('adds the usage columns to runs, all nullable, with the listed types', async () => {
    const columns = await readColumns();

    expect(columns.map(({ column_name }) => column_name)).toEqual(
      Object.keys(USAGE_COLUMNS).sort(),
    );

    for (const column of columns) {
      expect(column.data_type).toBe(USAGE_COLUMNS[column.column_name]);
      expect(column.is_nullable).toBe('YES');
    }
  });

  it('sizes the counters, the cost, the billing mode and the model list', async () => {
    const byName = new Map(
      (await readColumns()).map((column) => [column.column_name, column] as const),
    );

    expect(byName.get('input_tokens')?.numeric_precision).toBe(BIGINT_PRECISION);
    expect(byName.get('cost')).toMatchObject({
      numeric_precision: COST_PRECISION,
      numeric_scale: COST_SCALE,
    });
    expect(byName.get('billing')?.character_maximum_length).toBe(BILLING_LENGTH);
    expect(byName.get('models')?.udt_name).toBe('_text');
  });

  it('drops every column on the way down and brings them back on the way up', async () => {
    try {
      await db.migrate.down({ name: BUDGETS_MIGRATION });
      await db.migrate.down({ name: RUN_USAGE_MIGRATION });

      expect(await readColumns()).toEqual([]);
      expect(await db.schema.hasColumn('runs', 'heartbeat_at')).toBe(true);
    } finally {
      await db.migrate.latest();
    }

    expect((await readColumns()).map(({ column_name }) => column_name)).toEqual(
      Object.keys(USAGE_COLUMNS).sort(),
    );
  });
});
