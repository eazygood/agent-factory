import { describe, expect, it, vi } from 'vitest';

import type { CodingAgent } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  LINT_CHECK,
  TESTS_CHECK,
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  readEvents,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

describe('workClaimedHeadlessRun: checks and stopping', () => {
  const db = useMigratedDatabase();

  const exiting = ({ codes }: { codes: (number | null)[] }) => {
    const remaining = [...codes];

    return {
      runCheck: () =>
        Promise.resolve({ exitCode: remaining.shift() ?? 0, timedOut: false, outputTail: '' }),
    };
  };

  it('fails on the first check that exits non-zero and does not run the next one', async () => {
    const claim = await claimConfiguredRun({ db, checks: [TESTS_CHECK, LINT_CHECK] });
    const fake = fakeRunPorts({ sandbox: exiting({ codes: [2, 0] }) });

    const run = await runHeadless({ db, claim, fake });
    const events = await readEvents({ db, ticketId: claim.ticket.id });
    const checks = events.filter(({ type }) => type === 'check_ran');

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual(['Check "tests" failed (exit 2)']);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({
      payload: { command: 'pnpm test', exitCode: 2, source: 'worker' },
      actor: 'headless-a1f3',
      simulated: false,
    });
    expect(fake.inputsOf('sandbox.runCheck')).toHaveLength(1);
    expect(fake.namesOf()).not.toContain('git.pushBranch');
  });

  it('records one event per check that ran, passing ones included', async () => {
    const claim = await claimConfiguredRun({ db, checks: [TESTS_CHECK, LINT_CHECK] });
    const fake = fakeRunPorts({ sandbox: exiting({ codes: [0, 1] }) });

    await runHeadless({ db, claim, fake });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(events.filter(({ type }) => type === 'check_ran').map(({ message }) => message)).toEqual(
      ['Check "tests" passed', 'Check "lint" failed (exit 1)'],
    );
  });

  it('fails a check that timed out without an exit code', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      sandbox: {
        runCheck: () => Promise.resolve({ exitCode: null, timedOut: true, outputTail: '' }),
      },
    });

    await runHeadless({ db, claim, fake });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(finishedMessages({ events })).toEqual(['Check "tests" timed out']);
  });

  it('gives each check the run signal, a timeout and the log write', async () => {
    const claim = await claimConfiguredRun({ db });
    const controller = new AbortController();
    const fake = fakeRunPorts();

    await runHeadless({ db, claim, fake, signal: controller.signal });

    expect(fake.inputsOf('sandbox.runCheck')[0]).toMatchObject({
      runId: claim.run.id,
      sessionCheckoutPath: `/work/run-${claim.run.id}/claim-1/session`,
      command: 'pnpm test',
      timeoutMs: 600_000,
      signal: controller.signal,
      writeLog: fake.log.write,
    });
  });

  it('stops the agent through its signal and fails as stopped by the operator', async () => {
    const claim = await claimConfiguredRun({ db });
    const controller = new AbortController();
    const fake = fakeRunPorts();
    const given: AbortSignal[] = [];
    const agent = headlessAgent({
      workTicket: ({ signal }) => {
        given.push(signal);
        controller.abort();

        return Promise.resolve({ status: 'failed', message: RUN_FAILURES.agentError });
      },
    });

    const run = await runHeadless({ db, claim, fake, agent, signal: controller.signal });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(given[0]).toBe(controller.signal);
    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
    expect(fake.namesOf()).not.toContain('sandbox.runCheck');
  });

  it('does not start the agent when the run was already stopped', async () => {
    const claim = await claimConfiguredRun({ db });
    const controller = new AbortController();
    const workTicket = vi.fn<CodingAgent['workTicket']>();

    controller.abort();
    await runHeadless({
      db,
      claim,
      fake: fakeRunPorts(),
      agent: headlessAgent({ workTicket }),
      signal: controller.signal,
    });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(workTicket).not.toHaveBeenCalled();
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
  });

  it('fails as stopped by the operator when the stop arrives during a check', async () => {
    const claim = await claimConfiguredRun({ db });
    const controller = new AbortController();
    const fake = fakeRunPorts({
      sandbox: {
        runCheck: () => {
          controller.abort();

          return Promise.resolve({ exitCode: null, timedOut: false, outputTail: '' });
        },
      },
    });

    await runHeadless({ db, claim, fake, signal: controller.signal });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
    expect(events.filter(({ type }) => type === 'check_ran')).toEqual([]);
  });
});
