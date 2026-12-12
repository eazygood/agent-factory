import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { claimRun } from '../../src/managers/external-run-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import {
  EXTERNAL_AGENT,
  EXTERNAL_SESSION,
  intakeForAgent,
} from '../support/external-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  HEADLESS_WORKER,
  LEASE_MS,
  readRunRow,
  setHeartbeatAge,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';

const SWEEPER = 'sweeper-1';
const STALE = '3 minutes';
const FRESH = '10 seconds';
const EXPIRED_RUNS = 6;
const STOPPED_MESSAGE = 'The worker stopped before the run finished';

type Row = Record<string, unknown>;

describe('sweepExpiredRuns', () => {
  const db = useMigratedDatabase();

  const sweep = () =>
    sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: LEASE_MS, actor: SWEEPER });

  const staleRun = async ({ number = 1 }: { number?: number } = {}) => {
    const run = await startHeadlessRun({ db, number, workerId: `${HEADLESS_WORKER}-${number}` });

    await setHeartbeatAge({ db, runId: run.runId, age: STALE });

    return run;
  };

  const staleRuns = async ({ count }: { count: number }) => {
    const runs: { ticketId: number; runId: number }[] = [];

    for (let number = 1; number <= count; number += 1) {
      runs.push(await staleRun({ number }));
    }

    return runs;
  };

  const finishedEventsOf = ({ runId }: { runId: number }) =>
    db<Row>(DbTables.Events).where({ run_id: runId, type: 'run_finished' });

  it('fails a run whose heartbeat is 3 minutes old, with one run_finished and the ticket failed', async () => {
    const { runId, ticketId } = await staleRun();

    expect(await sweep()).toBe(1);

    expect(await readRunRow({ db, runId })).toMatchObject({
      status: 'failed',
      finished_at: expect.any(Date) as Date,
    });
    expect(await finishedEventsOf({ runId })).toEqual([
      expect.objectContaining({
        ticket_id: ticketId,
        actor: SWEEPER,
        message: STOPPED_MESSAGE,
        simulated: false,
        payload: null,
      }),
    ]);
    expect(await db<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      stage: 'failed',
    });
  });

  it('leaves a run beaten 10 seconds ago untouched', async () => {
    const { runId, ticketId } = await startHeadlessRun({ db });

    await setHeartbeatAge({ db, runId, age: FRESH });

    expect(await sweep()).toBe(0);
    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'running', finished_at: null });
    expect(await db<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      stage: 'in_progress',
    });
    expect(await countEvents({ db, type: 'run_finished' })).toBe(0);
  });

  it('leaves a running run with no heartbeat untouched', async () => {
    const { runId } = await startHeadlessRun({ db });

    await db(DbTables.Runs).where({ id: runId }).update({ heartbeat_at: null });

    expect(await sweep()).toBe(0);
    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'running' });
  });

  it('leaves a claude-code run untouched however old its heartbeat is', async () => {
    const { ticketId, runId } = await intakeForAgent({ db });

    await claimRun({ db, ticketId, agent: EXTERNAL_AGENT, sessionId: EXTERNAL_SESSION });
    await setHeartbeatAge({ db, runId, age: STALE });

    expect(await sweep()).toBe(0);
    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'running', finished_at: null });
    expect(await countEvents({ db, type: 'run_finished' })).toBe(0);
  });

  it('gives each expired run to exactly one of two concurrent sweeps', async () => {
    const runs = await staleRuns({ count: EXPIRED_RUNS });

    const counts = await Promise.all([sweep(), sweep()]);

    expect(counts[0] + counts[1]).toBe(EXPIRED_RUNS);
    expect(await countEvents({ db, type: 'run_finished' })).toBe(EXPIRED_RUNS);
    for (const { runId } of runs) {
      expect(await finishedEventsOf({ runId })).toHaveLength(1);
      expect(await readRunRow({ db, runId })).toMatchObject({ status: 'failed' });
    }
  });

  it('skips an expired run another transaction holds, and sweeps it once it is released', async () => {
    const held = await staleRun({ number: 1 });
    const free = await staleRun({ number: 2 });
    const holder = await db.transaction();

    try {
      await holder.raw('SELECT id FROM runs WHERE id = ? FOR UPDATE', [held.runId]);

      expect(await sweep()).toBe(1);
      expect(await readRunRow({ db, runId: free.runId })).toMatchObject({ status: 'failed' });
      expect(await readRunRow({ db, runId: held.runId })).toMatchObject({ status: 'running' });
    } finally {
      await holder.rollback();
    }

    expect(await sweep()).toBe(1);
    expect(await readRunRow({ db, runId: held.runId })).toMatchObject({ status: 'failed' });
  });

  it('cuts off the owner: after the sweep, renewLease and recordPullRequest return null', async () => {
    const { runId } = await staleRun();
    const lease = { db, runId, workerId: `${HEADLESS_WORKER}-1` };

    await sweep();

    expect(await runManager.renewLease(lease)).toBeNull();
    expect(
      await runManager.recordPullRequest({ ...lease, number: 7, url: 'https://example.test/7' }),
    ).toBeNull();
    expect(await runManager.finishFenced({ ...lease, status: 'succeeded' })).toBeNull();
    expect(await readRunRow({ db, runId })).toMatchObject({
      status: 'failed',
      pull_request_number: null,
    });
  });

  it('rolls every run back when recording run_finished fails', async () => {
    const { runId, ticketId } = await staleRun();

    try {
      await db.raw(`
      CREATE FUNCTION fail_run_finished() RETURNS trigger AS $$
      BEGIN
        IF NEW.type = 'run_finished' THEN RAISE EXCEPTION 'run_finished insert refused'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
      await db.raw(
        'CREATE TRIGGER fail_run_finished BEFORE INSERT ON events FOR EACH ROW EXECUTE FUNCTION fail_run_finished()',
      );

      await expect(sweep()).rejects.toThrow('run_finished insert refused');
    } finally {
      await db.raw('DROP TRIGGER IF EXISTS fail_run_finished ON events');
      await db.raw('DROP FUNCTION IF EXISTS fail_run_finished()');
    }

    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'running', finished_at: null });
    expect(await db<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      stage: 'in_progress',
    });
  });
});
