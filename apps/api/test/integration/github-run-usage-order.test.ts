import { describe, expect, it, vi } from 'vitest';

import type * as RunManager from '../../src/managers/run-manager.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, runHeadless } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  fakeModelAccess,
  FINAL_USAGE,
  LIVE_USAGE,
  readUsage,
  succeedingAgent,
} from '../support/run-usage-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const gate = vi.hoisted(() => ({ held: null as Promise<void> | null }));

// A live save the test can hold in the database call, to see what the final save does meanwhile.
vi.mock('../../src/managers/run-manager.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof RunManager>();

  return {
    ...actual,
    recordUsage: async (input: Parameters<typeof actual.recordUsage>[0]) => {
      await gate.held;

      return actual.recordUsage(input);
    },
  };
});

const WAIT_TIMEOUT_MS = 5_000;
const WAIT_INTERVAL_MS = 20;
const SETTLE_MS = 250;
const LATE_USAGE = { ...LIVE_USAGE, inputTokens: 900, modelCalls: 2 };

describe('the final usage save', () => {
  const db = useMigratedDatabase();

  it('waits for a live save still in flight, so the final totals are the last write', async () => {
    let release = () => undefined as void;

    gate.held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const claim = await claimConfiguredRun({ db });
    const access = fakeModelAccess({ lateUsage: LATE_USAGE });
    const fake = fakeRunPorts({ modelAccess: access.port });
    const running = runHeadless({ db, claim, fake, agent: succeedingAgent() });

    await waitFor({
      check: () => Promise.resolve(fake.namesOf().includes('modelAccess.close')),
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

    expect((await readUsage({ db, runId: claim.run.id }))?.usageFinalAt).toBeNull();

    release();
    await running;

    gate.held = null;

    const usage = await readUsage({ db, runId: claim.run.id });

    expect(usage).toMatchObject(FINAL_USAGE);
    expect(usage?.usageFinalAt).toBeInstanceOf(Date);
  });
});
