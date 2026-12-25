import { describe, expect, it } from 'vitest';

import type { CodingAgent } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import type { GatePort, RunIsolation } from '../../src/entities/run-isolation.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import {
  fakeGate,
  FAKE_GATE_ISOLATION,
  FAKE_GATE_URL,
  type FakeGate,
} from '../support/fake-gate.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  readEvents,
  runHeadless,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { checkFailing, checksReturning } from '../support/session-loop-fixtures.ts';

const alwaysFailing = () =>
  checksReturning({
    results: [checkFailing(), checkFailing(), checkFailing()],
  });

const REFUSED_HOST = 'evil.example.com';

// A gate that reports one refusal as it opens.
const reporting = (gate: FakeGate): Pick<GatePort, 'open'> => ({
  open: (input) => {
    input.onRefusedHost({ host: REFUSED_HOST });

    return gate.port.open(input);
  },
});

const recordingAgent = () => {
  const isolations: (RunIsolation | undefined)[] = [];
  const agent: CodingAgent = headlessAgent({
    workTicket: ({ isolation }) => {
      isolations.push(isolation);

      return Promise.resolve({ status: 'succeeded', message: 'done' });
    },
  });

  return { agent, isolations };
};

describe('workClaimedHeadlessRun: the gate', () => {
  const db = useMigratedDatabase();

  it('opens after the workspace and before the agent, with the hosts of the repo', async () => {
    const gate = fakeGate();
    const claim = await claimConfiguredRun({ db });

    await db(DbTables.Repos).update({ allowed_hosts: ['registry.npmjs.org'] });
    const fake = fakeRunPorts({ gate: gate.port });
    const agent = headlessAgent({
      workTicket: () => {
        fake.calls.push({ name: 'agent', input: null });

        return Promise.resolve({ status: 'succeeded', message: 'done' });
      },
    });

    await runHeadless({ db, claim, fake, agent });

    const order = fake.namesOf();

    expect(order.indexOf('workspace.prepare')).toBeLessThan(order.indexOf('gate.open'));
    expect(order.indexOf('gate.open')).toBeLessThan(order.indexOf('agent'));
    expect(gate.opened[0]).toMatchObject({ runId: claim.run.id, hosts: ['registry.npmjs.org'] });
    expect(gate.closed()).toBe(1);
  });

  it('gives the agent and the check its network, and its model address over the proxy one', async () => {
    const { agent, isolations } = recordingAgent();
    const gate = fakeGate();
    const env = { ANTHROPIC_BASE_URL: 'http://proxy', ANTHROPIC_AUTH_TOKEN: 'session' };

    const { fake } = await runScenario({
      db,
      agent,
      ports: {
        gate: gate.port,
        modelAccess: { open: () => ({ env, billing: 'api_key', secrets: [] }) },
      },
    });

    expect(isolations).toEqual([
      {
        network: FAKE_GATE_ISOLATION.network,
        env: { ...env, ANTHROPIC_BASE_URL: FAKE_GATE_URL },
      },
    ]);
    expect(fake.inputsOf('sandbox.runCheck')[0]).toMatchObject({ isolation: FAKE_GATE_ISOLATION });
  });

  it('fails the run without an agent when it cannot start', async () => {
    const { agent, isolations } = recordingAgent();
    const gate = fakeGate({ openError: new Error('docker said something') });

    const { run, events } = await runScenario({ db, agent, ports: { gate: gate.port } });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gateFailed]);
    expect(isolations).toEqual([]);
  });

  it('fails the run, with no further session, once it has stopped', async () => {
    const { agent, isolations } = recordingAgent();
    const gate = fakeGate();

    const { events } = await runScenario({
      db,
      agent,
      ports: {
        gate: gate.port,
        sandbox: {
          runCheck: () => {
            gate.die();

            return Promise.resolve(checkFailing());
          },
        },
      },
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gateDown]);
    expect(isolations).toHaveLength(1);
    expect(gate.closed()).toBe(1);
  });

  it('runs no check once it has stopped during a session', async () => {
    const gate = fakeGate();
    const agent = headlessAgent({
      workTicket: () => {
        gate.die();

        return Promise.resolve({ status: 'succeeded', message: 'done' });
      },
    });

    const { fake, events } = await runScenario({ db, agent, ports: { gate: gate.port } });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gateDown]);
    expect(fake.inputsOf('sandbox.runCheck')).toEqual([]);
  });

  it('closes when the run throws', async () => {
    const gate = fakeGate();
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      gate: {
        open: async (input) => ({
          ...(await gate.port.open(input)),
          isAlive: () => Promise.reject(new Error('boom')),
        }),
      },
    });

    await expect(runHeadless({ db, claim, fake })).rejects.toThrow('boom');
    expect(gate.closed()).toBe(1);
  });

  it('says that a request was refused on a failed run, without naming the host', async () => {
    const gate = fakeGate({ refused: 2 });

    const { events, claim, fake } = await runScenario({
      db,
      ports: { sandbox: alwaysFailing(), gate: reporting(gate) },
    });

    expect(finishedMessages({ events })).toEqual([
      `${RUN_FAILURES.gaveUp}. ${RUN_FAILURES.hostRefusedNote}`,
    ]);
    expect(fake.lines).toContain(`Refused a request to ${REFUSED_HOST}`);
    expect(JSON.stringify(await readEvents({ db, ticketId: claim.ticket.id }))).not.toContain(
      REFUSED_HOST,
    );
  });

  it('adds no note to a failed run that had no refusal', async () => {
    const { events } = await runScenario({ db, ports: { sandbox: alwaysFailing() } });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
  });
});
