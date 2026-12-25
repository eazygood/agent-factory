import { describe, expect, it, vi } from 'vitest';

import { createSimulatedAgent } from '../../src/adapters/simulated-agent-adapter.ts';
import { SIMULATED_FAIL_CHECK_LABEL, type CodingAgent } from '../../src/entities/coding-agent.ts';
import { NO_NETWORK_ISOLATION } from '../../src/entities/run-isolation.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { workNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

type Row = Record<string, unknown>;

describe('workNextRun', () => {
  const db = useMigratedDatabase();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const workOne = (agent: CodingAgent) => workNextRun({ db, agent, workerId: 'worker-a', logger });
  const timeline = ({ ticketId }: { ticketId: number }) =>
    db<Row>(DbTables.Events)
      .where({ ticket_id: ticketId })
      .orderBy([{ column: 'created_at' }, { column: 'id' }]);

  it('runs a ticket to done with the full simulated timeline', async () => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });

    expect(await workOne(createSimulatedAgent({ stepDelayMs: 0 }))).toBe(true);

    const events = await timeline({ ticketId });

    expect(events.map((event) => event.type)).toEqual([
      'ticket_created',
      'run_queued',
      'run_claimed',
      'file_inspected',
      'edit_prepared',
      'check_ran',
      'run_finished',
    ]);
    expect(events.map((event) => event.simulated)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
    expect(events.at(-1)).toMatchObject({ message: 'Run succeeded', actor: 'worker-a' });
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({
      status: 'succeeded',
      finished_at: expect.any(Date) as Date,
    });
    expect(await db<Row>(DbTables.Tickets).first()).toMatchObject({ stage: 'done' });
  });

  it('ends in failed when the ticket has the fail label', async () => {
    const { ticketId } = await intakeIssue({
      db,
      intake: sampleIntake({ labels: [SIMULATED_FAIL_CHECK_LABEL] }),
    });

    await workOne(createSimulatedAgent({ stepDelayMs: 0 }));

    const events = await timeline({ ticketId });

    expect(events.find((event) => event.type === 'check_ran')?.message).toMatch(/: failed$/);
    expect(events.at(-1)).toMatchObject({
      type: 'run_finished',
      message: 'Run failed: check pnpm test failed',
    });
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'failed' });
    expect(await db<Row>(DbTables.Tickets).first()).toMatchObject({ stage: 'failed' });
  });

  it('fails the run and ticket when the agent throws', async () => {
    logger.error.mockClear();
    await intakeIssue({ db, intake: sampleIntake() });

    await workOne(fakeAgent({ workTicket: () => Promise.reject(new Error('boom')) }));

    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'failed' });
    expect(await db<Row>(DbTables.Tickets).first()).toMatchObject({ stage: 'failed' });
    expect(await db<Row>(DbTables.Events).where({ type: 'run_finished' }).first()).toMatchObject({
      message: 'Run failed: the agent stopped with an error',
    });
    const events = await db<Row>(DbTables.Events);

    expect(
      JSON.stringify(events.map(({ message, payload }) => ({ message, payload }))),
    ).not.toContain('boom');
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('fails the run and ticket when the agent throws before returning a promise', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    await workOne(
      fakeAgent({
        workTicket: () => {
          throw new Error('boom');
        },
      }),
    );

    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'failed' });
    expect(await db<Row>(DbTables.Tickets).first()).toMatchObject({ stage: 'failed' });
  });

  it('hands the agent no workspace, a signal that never fires and a log that discards', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    const workTicket = vi.fn<CodingAgent['workTicket']>(() =>
      Promise.resolve({ status: 'succeeded', message: 'Fake agent finished' }),
    );

    await workOne(fakeAgent({ workTicket }));

    const input = workTicket.mock.calls[0]?.[0];

    expect(input?.workspacePath).toBeNull();
    expect(input?.signal.aborted).toBe(false);
    expect(input?.writeLog('a line')).toBeUndefined();
    expect(input?.isolation).toStrictEqual(NO_NETWORK_ISOLATION);
    expect(input?.ticket.issueNumber).toBe(sampleIntake().issue.number);
  });

  it('returns false when nothing is queued', async () => {
    expect(await workOne(fakeAgent())).toBe(false);
  });
});
