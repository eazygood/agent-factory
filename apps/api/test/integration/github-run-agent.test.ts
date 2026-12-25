import { describe, expect, it } from 'vitest';

import type { AgentOutcome, CodingAgent } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { FAKE_GATE_ISOLATION } from '../support/fake-gate.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  ANTHROPIC_KEY,
  agentFinishing,
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  readEvents,
  readStage,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const SECRET_ERROR = 'sk-ant-leaky-distinctive-error-text';
const SESSION_ENDED_PREFIX = /^Agent session \d+ ended: /;

// What each agent session ended with, without its number.
const sessionEndings = ({ events }: { events: { type: string; message: string }[] }) =>
  events
    .filter(({ type }) => type === 'agent_session_ended')
    .map(({ message }) => message.replace(SESSION_ENDED_PREFIX, ''));

describe('workClaimedHeadlessRun: agent', () => {
  const db = useMigratedDatabase();

  const failWith = async ({ outcome }: { outcome: AgentOutcome }) => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();
    const run = await runHeadless({ db, claim, fake, agent: agentFinishing(outcome) });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    return { run, fake, events, claim };
  };

  it('ends each session with the limit message, runs no check and gives up at the cap', async () => {
    const { run, fake, events, claim } = await failWith({
      outcome: { status: 'failed', message: RUN_FAILURES.agentLimit },
    });

    expect(run?.status).toBe('failed');
    expect(sessionEndings({ events })).toEqual([
      RUN_FAILURES.agentLimit,
      RUN_FAILURES.agentLimit,
      RUN_FAILURES.agentLimit,
    ]);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
    expect(fake.namesOf()).not.toContain('sandbox.runCheck');
    expect(fake.namesOf()).not.toContain('workspace.remove');
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
  });

  it('replaces any message the agent invented with the fixed error message', async () => {
    const { events } = await failWith({
      outcome: { status: 'failed', message: `Run failed: ${SECRET_ERROR}` },
    });

    expect(sessionEndings({ events })[0]).toBe(RUN_FAILURES.agentError);
    expect(JSON.stringify(events)).not.toContain(SECRET_ERROR);
  });

  it('treats a thrown agent as an agent error and logs its text only to the log', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();
    const agent = headlessAgent({ workTicket: () => Promise.reject(new Error(SECRET_ERROR)) });

    await runHeadless({ db, claim, fake, agent });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(sessionEndings({ events })[0]).toBe(RUN_FAILURES.agentError);
    expect(JSON.stringify(events)).not.toContain(SECRET_ERROR);
    expect(fake.lines.join('\n')).toContain(SECRET_ERROR);
  });

  it('registers the Anthropic key with the log before the agent starts and hands it its write', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();
    const seen: { secrets: string[]; input?: Parameters<CodingAgent['workTicket']>[0] } = {
      secrets: [],
    };
    const agent = headlessAgent({
      workTicket: (input) => {
        seen.secrets = [...fake.secrets];
        seen.input = input;

        return Promise.resolve({ status: 'failed', message: RUN_FAILURES.agentError });
      },
    });

    await runHeadless({ db, claim, fake, agent });

    expect(seen.secrets).toContain(ANTHROPIC_KEY);
    expect(seen.secrets).toContain('ghs_minted_token_1');
    expect(seen.input?.writeLog).toBe(fake.log.write);
    expect(seen.input?.workspacePath).toBe(`/work/run-${claim.run.id}/claim-1/session`);
    expect(seen.input?.ticket.id).toBe(claim.ticket.id);
    expect(seen.input?.isolation).toStrictEqual(FAKE_GATE_ISOLATION);
  });

  it('records each step the agent reports as an event of the worker, not simulated', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();
    const agent = headlessAgent({
      workTicket: async ({ reportStep }) => {
        await reportStep({ type: 'edit_prepared', message: 'Edited src/a.ts', payload: null });

        return { status: 'failed', message: RUN_FAILURES.agentError };
      },
    });

    await runHeadless({ db, claim, fake, agent });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(events.find(({ type }) => type === 'edit_prepared')).toMatchObject({
      message: 'Edited src/a.ts',
      actor: 'headless-a1f3',
      simulated: false,
    });
  });
});
