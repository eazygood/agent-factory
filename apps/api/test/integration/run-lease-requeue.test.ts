import { afterEach, describe, expect, it, vi } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  EXPIRED_HEARTBEAT_AGE,
  LEASE_MS,
  OTHER_WORKER,
  readRunRow,
  setHeartbeatAge,
  startExpiredRun,
} from '../support/run-lease-fixtures.ts';

const SWEEPER = 'sweeper-1';
const SWEEP_EVENT_TYPES = ['agent_session_ended', 'run_requeued', 'run_finished'];

type Row = Record<string, unknown>;

describe('sweepExpiredRuns: a run whose worker died', () => {
  const db = useMigratedDatabase();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const sweep = () =>
    sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: LEASE_MS, actor: SWEEPER });

  const sweepEventsOf = async ({ runId }: { runId: number }) => {
    const events = await db<Row>(DbTables.Events)
      .where({ run_id: runId })
      .whereIn('type', SWEEP_EVENT_TYPES)
      .orderBy('id');

    return events.map(({ type, message, actor, simulated, payload }) => ({
      type,
      message,
      actor,
      simulated,
      payload,
    }));
  };

  const stageOf = async ({ ticketId }: { ticketId: number }) =>
    (await db<Row>(DbTables.Tickets).where({ id: ticketId }).first())?.stage;

  it('requeues an expired run with sessions left', async () => {
    const { runId, ticketId, workerId } = await startExpiredRun({ db });

    await runManager.recordAgentStart({ db, runId, workerId, billing: 'api_key' });

    expect(await sweep()).toBe(1);

    expect(await readRunRow({ db, runId })).toMatchObject({
      status: 'queued',
      worker_id: null,
      heartbeat_at: null,
      claimed_at: null,
      finished_at: null,
      sessions_started: 1,
      usage_incomplete: true,
    });
    expect(await stageOf({ ticketId })).toBe('queued');
    expect(await sweepEventsOf({ runId })).toEqual([
      {
        type: 'agent_session_ended',
        message: 'Agent session 1 ended: The worker stopped before the run finished',
        actor: SWEEPER,
        simulated: false,
        payload: null,
      },
      {
        type: 'run_requeued',
        message: 'The worker stopped; the run was queued again',
        actor: SWEEPER,
        simulated: false,
        payload: null,
      },
    ]);
  });

  it.each([
    { case: 'before the agent started', startAgent: false, finishUsage: false },
    { case: 'after the agent wrote its final usage', startAgent: true, finishUsage: true },
  ])('keeps usage complete for a run that died $case', async ({ startAgent, finishUsage }) => {
    const { runId, workerId } = await startExpiredRun({ db });
    const lease = { db, runId, workerId };

    if (startAgent) {
      await runManager.recordAgentStart({ ...lease, billing: 'api_key' });
    }
    if (finishUsage) {
      await runManager.recordFinalUsage({ ...lease, usage: EMPTY_USAGE });
    }

    await sweep();

    expect(await readRunRow({ db, runId })).toMatchObject({
      status: 'queued',
      usage_incomplete: false,
    });
  });

  it('keeps usage incomplete once a session lost its usage', async () => {
    const { runId } = await startExpiredRun({ db });

    await db(DbTables.Runs).where({ id: runId }).update({ usage_incomplete: true });
    await sweep();

    expect(await readRunRow({ db, runId })).toMatchObject({ usage_incomplete: true });
  });

  it('a requeued run is claimed again and restarts', async () => {
    const { runId } = await startExpiredRun({ db });

    await sweep();

    const claimed = await runManager.claimNextQueued({
      db,
      workerId: OTHER_WORKER,
      agent: HEADLESS_AGENT_NAME,
      traceId: null,
    });

    expect(claimed).toMatchObject({
      id: runId,
      status: 'running',
      workerId: OTHER_WORKER,
      sessionsStarted: 2,
      claimCount: 2,
    });
  });

  it('gives up after the third dead worker and never claims a fourth session', async () => {
    const { runId, ticketId } = await startExpiredRun({ db });
    const claimAgain = () =>
      runManager.claimNextQueued({
        db,
        workerId: OTHER_WORKER,
        agent: HEADLESS_AGENT_NAME,
        traceId: null,
      });

    await sweep();
    expect(await claimAgain()).toMatchObject({ sessionsStarted: 2 });
    await setHeartbeatAge({ db, runId, age: EXPIRED_HEARTBEAT_AGE });
    await sweep();
    expect(await claimAgain()).toMatchObject({ sessionsStarted: 3 });
    await setHeartbeatAge({ db, runId, age: EXPIRED_HEARTBEAT_AGE });
    await sweep();

    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'failed' });
    expect(await stageOf({ ticketId })).toBe('failed');
    expect(await claimAgain()).toBeNull();
    expect((await sweepEventsOf({ runId })).map(({ type, message }) => [type, message])).toEqual([
      ['agent_session_ended', 'Agent session 1 ended: The worker stopped before the run finished'],
      ['run_requeued', 'The worker stopped; the run was queued again'],
      ['agent_session_ended', 'Agent session 2 ended: The worker stopped before the run finished'],
      ['run_requeued', 'The worker stopped; the run was queued again'],
      ['agent_session_ended', 'Agent session 3 ended: The worker stopped before the run finished'],
      ['run_finished', 'Gave up after 3 agent sessions'],
    ]);
  });

  it('leaves alone a run that is no longer running when the requeue reaches it', async () => {
    const { runId } = await startExpiredRun({ db });

    vi.spyOn(runManager, 'requeueExpired').mockResolvedValueOnce(null);

    expect(await sweep()).toBe(0);
    expect(await countEvents({ db, type: 'agent_session_ended' })).toBe(0);
    expect(await countEvents({ db, type: 'run_requeued' })).toBe(0);
    expect(await readRunRow({ db, runId })).toMatchObject({ status: 'running' });
  });
});
