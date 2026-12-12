import { describe, expect, it } from 'vitest';

import { useMigratedDatabase } from '../support/integration-db.ts';

const RUN_LEASE_MIGRATION = '20261211000001_run_lease.ts';
const HEARTBEAT_INDEX = 'runs_running_heartbeat';

type ColumnInfo = { data_type: string; is_nullable: string };
type IndexInfo = { indexdef: string };

describe('run lease migration', () => {
  const db = useMigratedDatabase();

  const readHeartbeatColumn = async () => {
    const result = await db.raw<{ rows: ColumnInfo[] }>(
      `SELECT data_type, is_nullable FROM information_schema.columns
       WHERE table_name = 'runs' AND column_name = 'heartbeat_at'`,
    );

    return result.rows[0];
  };

  const readHeartbeatIndex = async () => {
    const result = await db.raw<{ rows: IndexInfo[] }>(
      'SELECT indexdef FROM pg_indexes WHERE indexname = ?',
      [HEARTBEAT_INDEX],
    );

    return result.rows[0];
  };

  it('adds a nullable timestamptz heartbeat_at to runs', async () => {
    expect(await readHeartbeatColumn()).toEqual({
      data_type: 'timestamp with time zone',
      is_nullable: 'YES',
    });
  });

  it('indexes the running runs by agent and heartbeat', async () => {
    const index = await readHeartbeatIndex();

    expect(index?.indexdef).toContain('(agent, heartbeat_at)');
    expect(index?.indexdef).toContain("WHERE ((status)::text = 'running'::text)");
  });

  it('drops the index and the column on the way down', async () => {
    try {
      await db.migrate.down({ name: RUN_LEASE_MIGRATION });

      expect(await readHeartbeatIndex()).toBeUndefined();
      expect(await readHeartbeatColumn()).toBeUndefined();
    } finally {
      await db.migrate.latest();
    }

    expect(await readHeartbeatColumn()).toBeDefined();
    expect(await readHeartbeatIndex()).toBeDefined();
  });
});
