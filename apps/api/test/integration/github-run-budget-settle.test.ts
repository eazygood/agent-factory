import { describe, expect, it, vi } from 'vitest';

import type { CodingAgent } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { runAgentPhase } from '../../src/managers/github/run-pipeline/agent-phase.ts';
import { readBudget } from '../support/budget-run-fixtures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { phaseInput } from '../support/run-usage-fixtures.ts';
import {
  checkFailing,
  checksReturning,
  briefRecordingAgent,
} from '../support/session-loop-fixtures.ts';
import {
  closedWith,
  FIRST_SHARE,
  scriptedModelAccess,
} from '../support/session-budget-fixtures.ts';

const SHARE_PRECISION_DIGITS = 4;
const FIRST_COST = 0.3;
const SECOND_COST = 0.2;
const TAKEN_OVER_WORKER = 'headless-taken-over';

describe('the run pipeline settles every reservation exactly once', () => {
  const db = useMigratedDatabase();

  const budgetOf = ({ claim }: { claim: { run: { id: number }; ticket: { repoId: number } } }) =>
    readBudget({ db, runId: claim.run.id, repoId: claim.ticket.repoId });

  it('two sessions are each charged what they cost, and nothing stays reserved', async () => {
    const modelAccess = scriptedModelAccess({
      closes: [closedWith({ cost: FIRST_COST }), closedWith({ cost: SECOND_COST })],
    });
    const { claim, run } = await runScenario({
      db,
      ports: { modelAccess, sandbox: checksReturning({ results: [checkFailing()] }) },
    });
    const { run: runBudget, repo } = await budgetOf({ claim });

    expect(run?.status).toBe('succeeded');
    expect(runBudget.charged).toBeCloseTo(FIRST_COST + SECOND_COST);
    expect(runBudget.reservation).toBeNull();
    expect(repo.budgetSpent).toBeCloseTo(FIRST_COST + SECOND_COST);
    expect(repo.budgetReserved).toBe(0);
  });

  it('a session whose model access never opened is charged nothing', async () => {
    const modelAccess = scriptedModelAccess({ openFails: true });
    const { agent, briefs } = briefRecordingAgent();
    const { claim, events } = await runScenario({ db, agent, ports: { modelAccess } });
    const { run, repo } = await budgetOf({ claim });

    expect(briefs).toHaveLength(0);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
    expect(run).toMatchObject({ charged: 0, reservation: null });
    expect(repo).toMatchObject({ budgetSpent: 0, budgetReserved: 0 });
  });

  it('a session whose close failed is charged its whole reservation', async () => {
    const modelAccess = scriptedModelAccess({ closeFails: true });
    const { claim, run } = await runScenario({ db, ports: { modelAccess } });
    const { run: runBudget, repo } = await budgetOf({ claim });

    expect(run?.status).toBe('succeeded');
    expect(runBudget.charged).toBeCloseTo(FIRST_SHARE, SHARE_PRECISION_DIGITS);
    expect(runBudget.reservation).toBeNull();
    expect(repo.budgetSpent).toBe(runBudget.charged);
    expect(repo.budgetReserved).toBe(0);
  });

  it('an agent that throws is charged what its session cost', async () => {
    let calls = 0;
    const agent = headlessAgent({
      workTicket: () => {
        calls += 1;

        return calls === 1
          ? Promise.reject(new Error('the agent crashed'))
          : Promise.resolve({ status: 'succeeded', message: 'Agent finished' });
      },
    });
    const modelAccess = scriptedModelAccess({
      closes: [closedWith({ cost: FIRST_COST }), closedWith({ cost: SECOND_COST })],
    });
    const { claim } = await runScenario({ db, agent, ports: { modelAccess } });
    const { run, repo } = await budgetOf({ claim });

    expect(run.charged).toBeCloseTo(FIRST_COST + SECOND_COST);
    expect(run.reservation).toBeNull();
    expect(repo.budgetReserved).toBe(0);
  });

  it('a lease lost after the reserve leaves the reservation to the sweep, and the agent never runs', async () => {
    const claim = await claimConfiguredRun({ db });
    let loseLease = () => undefined;
    const fake = fakeRunPorts({
      modelAccess: scriptedModelAccess({ onOpen: () => loseLease() }),
    });
    const workTicket = vi.fn<CodingAgent['workTicket']>();
    const input = await phaseInput({ db, claim, fake, agent: headlessAgent({ workTicket }) });

    // The fence compares the row's worker with `ctx.workerId`, which `markStarted` reads after
    // `open`: a different id there is the same as a row some other worker owns.
    loseLease = () => {
      input.ctx.workerId = TAKEN_OVER_WORKER;
    };

    expect(await runAgentPhase(input)).toBeNull();
    expect(workTicket).not.toHaveBeenCalled();
    expect(fake.namesOf().filter((name) => name.startsWith('modelAccess.'))).toEqual([
      'modelAccess.open',
      'modelAccess.close',
    ]);

    const { run, repo } = await budgetOf({ claim });

    expect(run.charged).toBe(0);
    expect(run.reservation).not.toBeNull();
    expect(repo.budgetReserved).toBe(run.reservation?.reserved);
    expect(repo.budgetSpent).toBe(0);
  });
});
