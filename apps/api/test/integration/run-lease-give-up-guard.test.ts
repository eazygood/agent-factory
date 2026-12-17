import { afterEach, describe, expect, it, vi } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { LEASE_MS, readRunRow, startExpiredRun } from '../support/run-lease-fixtures.ts';

const SWEEPER = 'sweeper-1';

describe('sweepExpiredRuns: a run with no session left that is no longer running', () => {
  const db = useMigratedDatabase();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The row lock keeps this from happening in production; the write must not rely on it alone.
  it('does not fail a run that finished after the sweep read it', async () => {
    const { runId } = await startExpiredRun({ db, sessionsUsedUp: true });
    const staleRead = await runManager.findOne({ db, runId });

    await db(DbTables.Runs).where({ id: runId }).update({ status: 'succeeded' });
    vi.spyOn(runManager, 'findManyExpired').mockResolvedValueOnce([staleRead!]);

    const ended = await sweepExpiredRuns({
      db,
      agent: HEADLESS_AGENT_NAME,
      leaseMs: LEASE_MS,
      actor: SWEEPER,
    });

    expect(ended).toBe(0);
    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'succeeded' });
    expect(await countEvents({ db, type: 'agent_session_ended' })).toBe(0);
    expect(await countEvents({ db, type: 'run_finished' })).toBe(0);
  });
});
