import { MAX_AGENT_SESSIONS } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const CONCURRENT_CLAIMERS = 8;
const QUEUED_RUNS = 20;
const CLAIMER_LOOPS = 5;
const LOCK_GUARD_MS = 2000;

type Row = Record<string, unknown>;

// A regression that waits on the locked row would hang the suite; this fails fast instead.
const withinGuard = <T>({ promise }: { promise: Promise<T> }): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('claim blocked on a locked run')), LOCK_GUARD_MS);
    }),
  ]);

describe('claimNextRun', () => {
  const db = useMigratedDatabase();
  const agent = fakeAgent();

  it('claims the queued run, marks the ticket in progress and records run_claimed', async () => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent });

    expect(claim?.run).toMatchObject({
      status: 'running',
      workerId: 'worker-a',
      agent: 'simulated',
      claimedAt: expect.any(Date) as Date,
      heartbeatAt: expect.any(Date) as Date,
    });
    expect(claim?.ticket.stage).toBe('in_progress');
    const claimed = await db<Row>(DbTables.Events).where({ type: 'run_claimed' }).first();

    expect(claimed).toMatchObject({
      actor: 'worker-a',
      simulated: false,
      message: 'Claimed by worker-a',
      ticket_id: ticketId,
      run_id: claim?.run.id,
      payload: { agent: 'simulated' },
    });
  });

  it('a claim counts one claim and one session', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent });

    expect(claim?.run).toMatchObject({ sessionsStarted: 1, claimCount: 1 });
  });

  it('a run at the session cap is never claimed', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    await db(DbTables.Runs).update({ sessions_started: MAX_AGENT_SESSIONS });

    expect(await claimNextRun({ db, workerId: 'worker-a', agent })).toBeNull();
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued' });
  });

  it('returns null when nothing is queued, and never re-claims a running run', async () => {
    expect(await claimNextRun({ db, workerId: 'worker-a', agent })).toBeNull();
    await intakeIssue({ db, intake: sampleIntake() });
    await claimNextRun({ db, workerId: 'worker-a', agent });

    expect(await claimNextRun({ db, workerId: 'worker-b', agent })).toBeNull();
  });

  it('lets exactly one of 8 concurrent claimers take a single queued run', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const claims = await Promise.all(
      Array.from({ length: CONCURRENT_CLAIMERS }, (_, index) =>
        claimNextRun({ db, workerId: `worker-${index}`, agent }),
      ),
    );

    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await countEvents({ db, type: 'run_claimed' })).toBe(1);
  });

  it('claims each of 20 runs exactly once across 5 concurrent claimers', async () => {
    for (let number = 1; number <= QUEUED_RUNS; number += 1) {
      await intakeIssue({ db, intake: sampleIntake({ number }) });
    }
    const claimUntilEmpty = async (workerId: string) => {
      const runIds: number[] = [];

      for (
        let claim = await claimNextRun({ db, workerId, agent });
        claim;
        claim = await claimNextRun({ db, workerId, agent })
      ) {
        runIds.push(claim.run.id);
      }

      return runIds;
    };

    const runIds = (
      await Promise.all(
        Array.from({ length: CLAIMER_LOOPS }, (_, index) => claimUntilEmpty(`worker-${index}`)),
      )
    ).flat();

    expect(runIds).toHaveLength(QUEUED_RUNS);
    expect(new Set(runIds).size).toBe(QUEUED_RUNS);
  });

  it('skips a run locked by another transaction instead of waiting on it', async () => {
    await intakeIssue({ db, intake: sampleIntake({ number: 1 }) });
    await intakeIssue({ db, intake: sampleIntake({ number: 2 }) });
    const [headRunId, secondRunId] = (
      await db<{ id: number }>(DbTables.Runs).orderBy('id').select('id')
    ).map((row) => row.id);
    const holder = await db.transaction();

    try {
      await holder.raw(
        "SELECT id FROM runs WHERE status = 'queued' ORDER BY created_at, id LIMIT 1 FOR UPDATE",
      );

      const second = await withinGuard({
        promise: claimNextRun({ db, workerId: 'worker-a', agent }),
      });
      const none = await withinGuard({
        promise: claimNextRun({ db, workerId: 'worker-b', agent }),
      });

      expect(second?.run.id).toBe(secondRunId);
      expect(none).toBeNull();
    } finally {
      await holder.rollback();
    }

    const head = await claimNextRun({ db, workerId: 'worker-c', agent });

    expect(head?.run.id).toBe(headRunId);
  });

  it('rolls the claim back when recording run_claimed fails', async () => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });

    try {
      await db.raw(`
      CREATE FUNCTION fail_run_claimed() RETURNS trigger AS $$
      BEGIN
        IF NEW.type = 'run_claimed' THEN RAISE EXCEPTION 'run_claimed insert refused'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
      await db.raw(
        'CREATE TRIGGER fail_run_claimed BEFORE INSERT ON events FOR EACH ROW EXECUTE FUNCTION fail_run_claimed()',
      );

      await expect(claimNextRun({ db, workerId: 'worker-a', agent })).rejects.toThrow(
        'run_claimed insert refused',
      );
    } finally {
      await db.raw('DROP TRIGGER IF EXISTS fail_run_claimed ON events');
      await db.raw('DROP FUNCTION IF EXISTS fail_run_claimed()');
    }

    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({
      status: 'queued',
      worker_id: null,
      claimed_at: null,
    });
    expect(await db<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      stage: 'queued',
    });
    expect(await countEvents({ db, type: 'run_claimed' })).toBe(0);
  });
});
