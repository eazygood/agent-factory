import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const RUN_TRACE_ID_MIGRATION = '20261217000002_run_trace_id.ts';
const TRACE_ID_LENGTH = 32;
const FIRST_TRACE_ID = 'a'.repeat(TRACE_ID_LENGTH);
const SECOND_TRACE_ID = 'b'.repeat(TRACE_ID_LENGTH);
const CHECK_VIOLATION = '23514';

describe('runs.trace_id', () => {
  const db = useMigratedDatabase();
  const agent = fakeAgent();

  const hasTraceIdColumn = async (): Promise<boolean> =>
    db.schema.hasColumn(DbTables.Runs, 'trace_id');

  // What the lease sweep does to a run whose worker died.
  const requeueRun = () =>
    db(DbTables.Runs).update({
      status: 'queued',
      worker_id: null,
      heartbeat_at: null,
      claimed_at: null,
    });

  const claimTraced = async ({ traceId }: { traceId: string }) => {
    const claim = await claimNextRun({ db, workerId: 'worker-a', agent, traceId });

    return claim?.run;
  };

  const claimUntraced = async () => {
    const claim = await claimNextRun({ db, workerId: 'worker-a', agent });

    return claim?.run;
  };

  it('the migration adds a nullable trace_id that only takes 32 hex characters', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    const created = await db<{ id: number }>(DbTables.Runs).first('id');

    expect(await runManager.findOne({ db, runId: created!.id })).toMatchObject({ traceId: null });
    await expect(db(DbTables.Runs).update({ trace_id: 'abc' })).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await expect(
      db(DbTables.Runs).update({ trace_id: 'A'.repeat(TRACE_ID_LENGTH) }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(db(DbTables.Runs).update({ trace_id: FIRST_TRACE_ID })).resolves.toBe(1);

    try {
      await db.migrate.down({ name: RUN_TRACE_ID_MIGRATION });

      expect(await hasTraceIdColumn()).toBe(false);
    } finally {
      await db.migrate.latest();
    }

    expect(await hasTraceIdColumn()).toBe(true);
  });

  it('a claim with a trace id stores it', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const run = await claimTraced({ traceId: FIRST_TRACE_ID });

    expect(run?.traceId).toBe(FIRST_TRACE_ID);
    expect(await db(DbTables.Runs).first('trace_id')).toEqual({ trace_id: FIRST_TRACE_ID });
  });

  it('a later claim keeps the first trace id', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    await claimTraced({ traceId: FIRST_TRACE_ID });
    await requeueRun();

    const run = await claimTraced({ traceId: SECOND_TRACE_ID });

    expect(run).toMatchObject({ status: 'running', claimCount: 2, traceId: FIRST_TRACE_ID });
  });

  it('a claim without tracing leaves trace_id null', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const run = await claimUntraced();

    expect(run?.traceId).toBeNull();
  });

  it('a claim without tracing keeps an existing trace id', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    await claimTraced({ traceId: FIRST_TRACE_ID });
    await requeueRun();

    const run = await claimUntraced();

    expect(run).toMatchObject({ status: 'running', claimCount: 2, traceId: FIRST_TRACE_ID });
  });
});
