import { afterEach, describe, expect, it, vi } from 'vitest';

import { SETTLE_ATTEMPTS, SETTLE_RETRY_DELAY_MS } from '../../src/entities/run-constants.ts';
import { runAgentPhase } from '../../src/managers/github/run-pipeline/agent-phase.ts';
import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import * as budgetManager from '../../src/managers/budget-manager.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { readBudget } from '../support/budget-run-fixtures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { recordingWaits } from '../support/fake-waits.ts';
import {
  claimConfiguredRun,
  headlessAgent,
  readEvents,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { phaseInput } from '../support/run-usage-fixtures.ts';
import {
  EXPIRED_HEARTBEAT_AGE,
  LEASE_MS,
  readRunRow,
  setHeartbeatAge,
} from '../support/run-lease-fixtures.ts';
import { closedWith, scriptedModelAccess } from '../support/session-budget-fixtures.ts';

const SESSION_COST_USD = 0.3;
const DATABASE_FAILURE = 'connection reset by peer';

describe('a session whose settle throws is settled again, so its reservation is not leaked', () => {
  const db = useMigratedDatabase();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a settle that throws once is retried and charges the session exactly once', async () => {
    const settle = vi
      .spyOn(budgetManager, 'settleSession')
      .mockRejectedValueOnce(new Error(DATABASE_FAILURE));
    const waits = recordingWaits();
    const modelAccess = scriptedModelAccess({
      closes: [closedWith({ costUsd: SESSION_COST_USD })],
    });
    const { claim, run } = await runScenario({
      db,
      ports: { modelAccess },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });
    const { run: runBudget, repo } = await readBudget({
      db,
      runId: claim.run.id,
      repoId: claim.ticket.repoId,
    });

    expect(run?.status).toBe('succeeded');
    expect(settle).toHaveBeenCalledTimes(2);
    expect(waits.delays).toEqual([SETTLE_RETRY_DELAY_MS]);
    expect(runBudget.chargedUsd).toBe(SESSION_COST_USD);
    expect(runBudget.reservation).toBeNull();
    expect(repo.budgetSpentUsd).toBe(SESSION_COST_USD);
    expect(repo.budgetReservedUsd).toBe(0);
  });

  it('a settle that committed but threw is retried and changes nothing the second time', async () => {
    const realSettle = budgetManager.settleSession;
    const settle = vi
      .spyOn(budgetManager, 'settleSession')
      .mockImplementationOnce(async (input) => {
        await realSettle(input);

        throw new Error(DATABASE_FAILURE);
      });
    const modelAccess = scriptedModelAccess({
      closes: [closedWith({ costUsd: SESSION_COST_USD })],
    });
    const { claim, run } = await runScenario({
      db,
      ports: { modelAccess },
      waitBeforeNextAttempt: recordingWaits().waitBeforeNextAttempt,
    });
    const { run: runBudget, repo } = await readBudget({
      db,
      runId: claim.run.id,
      repoId: claim.ticket.repoId,
    });

    expect(run?.status).toBe('succeeded');
    expect(settle).toHaveBeenCalledTimes(2);
    expect(runBudget.chargedUsd).toBe(SESSION_COST_USD);
    expect(runBudget.reservation).toBeNull();
    expect(repo.budgetSpentUsd).toBe(SESSION_COST_USD);
    expect(repo.budgetReservedUsd).toBe(0);
  });

  it('a settle that throws every time halts the phase, and the sweep then settles the run', async () => {
    const settle = vi
      .spyOn(budgetManager, 'settleSession')
      .mockRejectedValue(new Error(DATABASE_FAILURE));
    const waits = recordingWaits();
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({ modelAccess: scriptedModelAccess() });
    const input = await phaseInput({ db, claim, fake, agent: headlessAgent() });

    input.ctx.waitBeforeNextAttempt = waits.waitBeforeNextAttempt;

    const phase = await runAgentPhase(input);
    const events = await readEvents({ db, ticketId: claim.ticket.id });
    const budgetIds = { db, runId: claim.run.id, repoId: claim.ticket.repoId };
    const open = await readBudget(budgetIds);

    // A halt, as for a lost lease: the run is left `running` with its reservation open, so the
    // sweep owns the settle once the worker stops beating.
    expect(phase).toBeNull();
    expect(await readRunRow({ db, runId: claim.run.id })).toMatchObject({ status: 'running' });
    expect(open.run.reservation).not.toBeNull();
    expect(open.repo.budgetReservedUsd).toBeGreaterThan(0);

    const settleAttempts = settle.mock.calls.length;

    await setHeartbeatAge({ db, runId: claim.run.id, age: EXPIRED_HEARTBEAT_AGE });
    vi.restoreAllMocks();

    expect(
      await sweepExpiredRuns({
        db,
        agent: HEADLESS_AGENT_NAME,
        leaseMs: LEASE_MS,
        actor: 'sweeper',
      }),
    ).toBe(1);

    const settled = await readBudget(budgetIds);

    expect(settled.run.reservation).toBeNull();
    expect(settled.run.chargedUsd).toBe(open.run.reservation?.reservedUsd);
    expect(settled.repo.budgetReservedUsd).toBe(0);
    expect(settleAttempts).toBe(SETTLE_ATTEMPTS);
    expect(waits.delays).toEqual(Array(SETTLE_ATTEMPTS - 1).fill(SETTLE_RETRY_DELAY_MS));
    expect(
      fake.lines.filter((line) => line === `budget settle failed: ${DATABASE_FAILURE}`),
    ).toHaveLength(SETTLE_ATTEMPTS);
    expect(events.map(({ message }) => message).join('\n')).not.toContain(DATABASE_FAILURE);
  });
});
