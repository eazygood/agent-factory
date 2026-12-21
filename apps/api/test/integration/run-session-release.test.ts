import { describe, expect, it } from 'vitest';

import { currentBudgetMonth } from '../../src/entities/budget.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, runHeadless } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  HEADLESS_WORKER,
  OTHER_WORKER,
  readRunRow,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';
import { briefRecordingAgent } from '../support/session-loop-fixtures.ts';
import { closedWith, scriptedModelAccess } from '../support/session-budget-fixtures.ts';

const MONTH_FULLY_SPENT = 25;
const ORDINARY_COST = 0.1;
const SMALL_CAP = 0.3;
const AGENT_ERROR = { status: 'failed' as const, message: RUN_FAILURES.agentError };

describe('a refused reserve gives the session slot back', () => {
  const db = useMigratedDatabase();

  const sessionsStartedOf = async ({ runId }: { runId: number }) =>
    (await readRunRow({ db, runId })).sessions_started;

  it('a repo out of budget leaves the run with no session counted', async () => {
    const claim = await claimConfiguredRun({ db });

    await db(DbTables.Repos)
      .where({ id: claim.ticket.repoId })
      .update({
        budget_month: currentBudgetMonth({ now: new Date() }),
        budget_spent: MONTH_FULLY_SPENT,
      });
    await runHeadless({ db, claim, fake: fakeRunPorts() });

    expect(await sessionsStartedOf({ runId: claim.run.id })).toBe(0);
  });

  it('a later session refused for lack of cap room is not counted', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      modelAccess: scriptedModelAccess({ closes: [closedWith({ cost: ORDINARY_COST })] }),
    });
    const { agent } = briefRecordingAgent({ outcomes: [AGENT_ERROR] });

    await db(DbTables.Runs).where({ id: claim.run.id }).update({ run_cap: SMALL_CAP });
    await runHeadless({ db, claim, fake, agent });

    expect(await sessionsStartedOf({ runId: claim.run.id })).toBe(1);
  });

  describe('releaseSessionFenced', () => {
    it('takes one session back from the owner of the running run', async () => {
      const { runId } = await startHeadlessRun({ db });

      const run = await runManager.releaseSessionFenced({
        db,
        runId,
        workerId: HEADLESS_WORKER,
      });

      expect(run?.sessionsStarted).toBe(0);
      expect(await sessionsStartedOf({ runId })).toBe(0);
    });

    it('returns null for another worker and leaves the count alone', async () => {
      const { runId } = await startHeadlessRun({ db });

      expect(
        await runManager.releaseSessionFenced({ db, runId, workerId: OTHER_WORKER }),
      ).toBeNull();
      expect(await sessionsStartedOf({ runId })).toBe(1);
    });

    it('never takes the count below zero', async () => {
      const { runId } = await startHeadlessRun({ db });

      await runManager.releaseSessionFenced({ db, runId, workerId: HEADLESS_WORKER });

      expect(
        await runManager.releaseSessionFenced({ db, runId, workerId: HEADLESS_WORKER }),
      ).toBeNull();
      expect(await sessionsStartedOf({ runId })).toBe(0);
    });
  });
});
