import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME, SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const RESERVED_AGENT = 'claude-code';
const SESSION_ID = 'session-a';

type Row = Record<string, unknown>;

const headlessAgent = () => fakeAgent({ name: HEADLESS_AGENT_NAME, simulated: false });

describe('run reservation', () => {
  const db = useMigratedDatabase();

  it('stores the intake agent on the queued run', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake(), agent: RESERVED_AGENT } });

    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({
      status: 'queued',
      agent: RESERVED_AGENT,
    });
  });

  it('leaves the agent empty when intake names none', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued', agent: null });
  });

  it('keeps the simulated worker from claiming a run reserved for another agent', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake(), agent: RESERVED_AGENT } });

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() });

    expect(claim).toBeNull();
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued' });
    expect(await countEvents({ db, type: 'run_claimed' })).toBe(0);
  });

  it('lets an agent claim a run reserved for its own name', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake(), agent: RESERVED_AGENT } });

    const claim = await claimNextRun({
      db,
      workerId: 'worker-a',
      agent: fakeAgent({ name: RESERVED_AGENT, simulated: false }),
    });

    expect(claim?.run).toMatchObject({ status: 'running', agent: RESERVED_AGENT });
  });

  it('skips an older reserved run and claims the next unreserved one', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake({ number: 1 }), agent: RESERVED_AGENT } });
    await intakeIssue({ db, intake: sampleIntake({ number: 2 }) });
    const [, unreservedRunId] = (
      await db<{ id: number }>(DbTables.Runs).orderBy('id').select('id')
    ).map((row) => row.id);

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() });

    expect(claim?.run.id).toBe(unreservedRunId);
  });

  it('lets the simulated agent claim unreserved runs and runs reserved for it, in order', async () => {
    await intakeIssue({ db, intake: sampleIntake({ number: 1 }) });
    await intakeIssue({
      db,
      intake: { ...sampleIntake({ number: 2 }), agent: SIMULATED_AGENT_NAME },
    });

    const first = await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() });
    const second = await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() });

    expect([first?.run.ticketId, second?.run.ticketId]).toEqual([1, 2]);
    expect([first?.run.agent, second?.run.agent]).toEqual([
      SIMULATED_AGENT_NAME,
      SIMULATED_AGENT_NAME,
    ]);
    expect(await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() })).toBeNull();
  });

  it('keeps the simulated agent off a run reserved for claude-headless', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake(), agent: HEADLESS_AGENT_NAME } });

    expect(await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() })).toBeNull();
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued' });
  });

  it('keeps claude-headless off an unreserved run, and lets it claim its own', async () => {
    await intakeIssue({ db, intake: sampleIntake({ number: 1 }) });

    expect(await claimNextRun({ db, workerId: 'worker-h', agent: headlessAgent() })).toBeNull();

    await intakeIssue({
      db,
      intake: { ...sampleIntake({ number: 2 }), agent: HEADLESS_AGENT_NAME },
    });
    const claim = await claimNextRun({ db, workerId: 'worker-h', agent: headlessAgent() });

    expect(claim?.run).toMatchObject({ ticketId: 2, agent: HEADLESS_AGENT_NAME });
  });

  it('claims nothing for a disconnected repo, then claims once it is connected again', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    await db(DbTables.Repos).update({ status: 'disconnected' });

    expect(await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() })).toBeNull();

    await db(DbTables.Repos).update({ status: 'connected' });

    expect(await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() })).not.toBeNull();
  });

  it('refuses a claim by ticket on a disconnected repo, then allows it once connected again', async () => {
    const { ticketId } = await intakeIssue({
      db,
      intake: { ...sampleIntake(), agent: RESERVED_AGENT },
    });
    const claim = () =>
      runManager.claimQueuedForAgent({
        db,
        ticketId,
        agent: RESERVED_AGENT,
        sessionId: SESSION_ID,
      });

    await db(DbTables.Repos).update({ status: 'disconnected' });

    expect(await claim()).toBeNull();

    await db(DbTables.Repos).update({ status: 'connected' });

    expect(await claim()).toMatchObject({ status: 'running', workerId: SESSION_ID });
  });

  it('stamps the heartbeat on a claim by either path', async () => {
    const { ticketId } = await intakeIssue({
      db,
      intake: { ...sampleIntake({ number: 1 }), agent: RESERVED_AGENT },
    });

    await intakeIssue({ db, intake: sampleIntake({ number: 2 }) });

    const byTicket = await runManager.claimQueuedForAgent({
      db,
      ticketId,
      agent: RESERVED_AGENT,
      sessionId: SESSION_ID,
    });
    const next = await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() });

    expect(byTicket?.heartbeatAt).toBeInstanceOf(Date);
    expect(next?.run.heartbeatAt).toBeInstanceOf(Date);
  });
});
