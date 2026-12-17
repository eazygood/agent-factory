import { describe, expect, it } from 'vitest';

import { EMPTY_USAGE, type ModelUsage } from '../../src/entities/model-usage.ts';
import { runAgentPhase } from '../../src/managers/github/run-pipeline/agent-phase.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, headlessAgent, WORKER } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { fakeModelAccess, phaseInput, readUsage } from '../support/run-usage-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const WAIT_TIMEOUT_MS = 5_000;
const WAIT_INTERVAL_MS = 20;

const FIRST_SESSION: ModelUsage = {
  ...EMPTY_USAGE,
  inputTokens: 100,
  modelCalls: 1,
  models: ['claude-sonnet-5-5'],
  costUsd: 0.01,
};

const SECOND_SESSION: ModelUsage = {
  ...EMPTY_USAGE,
  inputTokens: 50,
  modelCalls: 1,
  models: ['claude-haiku-5-5'],
  costUsd: 0.005,
};

describe('usage across the agent sessions of one run', () => {
  const db = useMigratedDatabase();

  const claimWithFirstSession = async ({ firstSession }: { firstSession: ModelUsage }) => {
    const claim = await claimConfiguredRun({ db });
    const lease = { db, runId: claim.run.id, workerId: WORKER };

    await runManager.recordAgentStart({ ...lease, billing: 'api_key' });
    await runManager.recordFinalUsage({ ...lease, usage: firstSession });

    return claim;
  };

  it('a second session adds to the first', async () => {
    const claim = await claimWithFirstSession({ firstSession: FIRST_SESSION });
    const runId = claim.run.id;
    const access = fakeModelAccess({ final: SECOND_SESSION });
    const seen: Awaited<ReturnType<typeof readUsage>>[] = [];
    const agent = headlessAgent({
      workTicket: async () => {
        seen.push(await readUsage({ db, runId }));

        access.emit(SECOND_SESSION);
        await waitFor({
          check: async () => (await readUsage({ db, runId }))?.inputTokens === 150,
          timeoutMs: WAIT_TIMEOUT_MS,
          intervalMs: WAIT_INTERVAL_MS,
        });
        seen.push(await readUsage({ db, runId }));

        return { status: 'succeeded', message: 'Agent finished' };
      },
    });
    const fake = fakeRunPorts({ modelAccess: access.port });

    await runAgentPhase(await phaseInput({ db, claim, fake, agent }));

    expect(seen[0]).toMatchObject({ inputTokens: 100, costUsd: 0.01, usageFinalAt: null });
    expect(seen[1]).toMatchObject({ inputTokens: 150, usageFinalAt: null });
    expect(seen[1]?.costUsd).toBeCloseTo(0.015);

    const final = await readUsage({ db, runId });

    expect(final).toMatchObject({ inputTokens: 150, modelCalls: 2 });
    expect(final?.costUsd).toBeCloseTo(0.015);
    expect(final?.models).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(final?.usageFinalAt).toBeInstanceOf(Date);
  });

  it('a second start keeps a cost that is unknown instead of zeroing it', async () => {
    const claim = await claimWithFirstSession({
      firstSession: { ...FIRST_SESSION, costUsd: null },
    });

    const restarted = await runManager.recordAgentStart({
      db,
      runId: claim.run.id,
      workerId: WORKER,
      billing: 'api_key',
    });

    expect(restarted?.usage).toMatchObject({ inputTokens: 100, costUsd: null, usageFinalAt: null });
  });

  it('keeps the time the first session started', async () => {
    const claim = await claimWithFirstSession({ firstSession: FIRST_SESSION });
    const firstStartedAt = (await readUsage({ db, runId: claim.run.id }))?.agentStartedAt;

    const restarted = await runManager.recordAgentStart({
      db,
      runId: claim.run.id,
      workerId: WORKER,
      billing: 'api_key',
    });

    expect(restarted?.usage?.agentStartedAt).toEqual(firstStartedAt);
  });
});
