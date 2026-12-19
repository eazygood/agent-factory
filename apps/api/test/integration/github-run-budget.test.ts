import { describe, expect, it } from 'vitest';

import { currentBudgetMonth } from '../../src/entities/budget.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { retryFailedTicket } from '../../src/managers/ticket-retry-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { readBudget } from '../support/budget-run-fixtures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  readEvents,
  readStage,
  runHeadless,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { EDIT_PATCH } from '../support/run-patch-fixtures.ts';
import { FINAL_USAGE } from '../support/run-usage-fixtures.ts';
import { briefRecordingAgent, messagesOf } from '../support/session-loop-fixtures.ts';
import {
  closedWith,
  FIRST_SHARE_USD,
  scriptedModelAccess,
} from '../support/session-budget-fixtures.ts';

const AGENT_ERROR = { status: 'failed' as const, message: RUN_FAILURES.agentError };
const RUN_CAP_MESSAGE = 'The run reached its $2.00 spending limit';
const NO_ROOM_MESSAGE = "Too little of the run's $0.30 spending limit is left for another session";
const SHARE_SPENT_MESSAGE = "The session reached its share of the run's spending limit";
const SHARE_PRECISION_DIGITS = 4;
const MONTH_FULLY_SPENT_USD = 25;
const COST_WITHIN_SHARE_USD = 0.5;
const COST_OVER_SHARE_USD = 0.9;
const SECOND_SESSION_COST_USD = 0.7;
const ORDINARY_COST_USD = 0.1;
const SMALL_CAP_USD = 0.3;

describe('the run pipeline enforces a session budget', () => {
  const db = useMigratedDatabase();

  it('a run whose share is spent with sessions left keeps its patch and starts the next session', async () => {
    const modelAccess = scriptedModelAccess({
      closes: [closedWith({ costUsd: COST_WITHIN_SHARE_USD, refusal: 'allowance_spent' })],
    });
    const { agent, briefs } = briefRecordingAgent();
    const { events, fake, run } = await runScenario({ db, agent, ports: { modelAccess } });

    expect(messagesOf({ events, type: 'agent_session_ended' })).toContain(
      `Agent session 1 ended: ${SHARE_SPENT_MESSAGE}`,
    );
    expect(briefs.map(({ kind }) => kind)).toEqual(['first', 'retry']);
    expect(briefs[1]?.previousFailure).toBe(RUN_FAILURES.sessionShareReached);
    expect(fake.inputsOf('git.applyPatch')[0]).toMatchObject({ patch: EDIT_PATCH });
    expect(run?.status).toBe('succeeded');
  });

  it("the last session's spent share ends the run with the run-cap message", async () => {
    const spent = (costUsd: number) => closedWith({ costUsd, refusal: 'allowance_spent' });
    const modelAccess = scriptedModelAccess({
      closes: [
        spent(COST_WITHIN_SHARE_USD),
        spent(SECOND_SESSION_COST_USD),
        spent(COST_WITHIN_SHARE_USD),
      ],
    });
    const { agent, briefs } = briefRecordingAgent();
    const { claim, events, fake } = await runScenario({ db, agent, ports: { modelAccess } });

    expect(briefs).toHaveLength(3);
    expect(finishedMessages({ events })).toEqual([RUN_CAP_MESSAGE]);
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
    expect(fake.namesOf()).not.toContain('git.pushCommit');
    expect(await retryFailedTicket({ db, ticketId: claim.ticket.id })).toMatchObject({
      queued: true,
    });
  });

  it('a repo out of budget ends the run before the agent opens', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();

    await db(DbTables.Repos)
      .where({ id: claim.ticket.repoId })
      .update({
        budget_month: currentBudgetMonth({ now: new Date() }),
        budget_spent_usd: MONTH_FULLY_SPENT_USD,
      });
    await runHeadless({ db, claim, fake });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(fake.inputsOf('modelAccess.open')).toEqual([]);
    // A session that never reserved never started, so the timeline must not say it did.
    expect(messagesOf({ events, type: 'agent_session_started' })).toEqual([]);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.repoBudgetUsedUp]);
    expect(await retryFailedTicket({ db, ticketId: claim.ticket.id })).toMatchObject({
      queued: true,
    });
  });

  it('a refused session ends with the budget failure, not agentError', async () => {
    const modelAccess = scriptedModelAccess({
      closes: [
        closedWith({ costUsd: ORDINARY_COST_USD }),
        closedWith({ costUsd: ORDINARY_COST_USD }),
        closedWith({ costUsd: COST_WITHIN_SHARE_USD, refusal: 'allowance_spent' }),
      ],
    });
    const { agent, briefs } = briefRecordingAgent({
      outcomes: [AGENT_ERROR, AGENT_ERROR, AGENT_ERROR],
    });
    const { events } = await runScenario({ db, agent, ports: { modelAccess } });

    expect(briefs).toHaveLength(3);
    expect(finishedMessages({ events })).toEqual([RUN_CAP_MESSAGE]);
    expect(messagesOf({ events, type: 'agent_session_ended' })).toEqual([
      `Agent session 1 ended: ${RUN_FAILURES.agentError}`,
      `Agent session 2 ended: ${RUN_FAILURES.agentError}`,
    ]);
  });

  it('a later session refused at the reserve ends the run without claiming the cap is spent', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      modelAccess: scriptedModelAccess({ closes: [closedWith({ costUsd: ORDINARY_COST_USD })] }),
    });
    const { agent, briefs } = briefRecordingAgent({ outcomes: [AGENT_ERROR] });

    // $0.10 spent of a $0.30 cap leaves less than a session needs.
    await db(DbTables.Runs).where({ id: claim.run.id }).update({ run_cap_usd: SMALL_CAP_USD });
    await runHeadless({ db, claim, fake, agent });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(briefs).toHaveLength(1);
    // No start event for the refused session, and no claim that the cap is spent: it is not.
    expect(messagesOf({ events, type: 'agent_session_started' })).toEqual(['Agent session 1']);
    expect(finishedMessages({ events })).toEqual([NO_ROOM_MESSAGE]);
  });

  it('an unpriced model ends the run at once', async () => {
    const modelAccess = scriptedModelAccess({
      closes: [closedWith({ costUsd: 0, refusal: 'unpriced_model' })],
    });
    const { agent, briefs } = briefRecordingAgent();
    const { events } = await runScenario({ db, agent, ports: { modelAccess } });

    expect(briefs).toHaveLength(1);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.unpricedModel]);
    expect(messagesOf({ events, type: 'agent_session_started' })).toHaveLength(1);
  });

  it('a session that crossed its allowance but was never refused publishes', async () => {
    const modelAccess = scriptedModelAccess({
      closes: [closedWith({ costUsd: COST_OVER_SHARE_USD })],
    });
    const { claim, fake, run } = await runScenario({ db, ports: { modelAccess } });

    expect(run?.status).toBe('succeeded');
    expect(fake.namesOf()).toContain('git.pushCommit');
    expect(fake.namesOf()).toContain('github.openPullRequest');
    expect(
      (await readBudget({ db, runId: claim.run.id, repoId: claim.ticket.repoId })).run.chargedUsd,
    ).toBe(COST_OVER_SHARE_USD);
  });

  it('settle charges the session after it ends', async () => {
    const modelAccess = scriptedModelAccess({ closes: [{ usage: FINAL_USAGE, refusal: null }] });
    const { claim } = await runScenario({ db, ports: { modelAccess } });
    const { run, repo } = await readBudget({
      db,
      runId: claim.run.id,
      repoId: claim.ticket.repoId,
    });

    expect(run.chargedUsd).toBe(FINAL_USAGE.costUsd);
    expect(run.reservation).toBeNull();
    expect(repo.budgetReservedUsd).toBe(0);
    expect(repo.budgetSpentUsd).toBe(FINAL_USAGE.costUsd);
  });

  it('the proxy is opened with the reserved allowance', async () => {
    const { fake } = await runScenario({ db, ports: { modelAccess: scriptedModelAccess() } });

    const [opened] = fake.inputsOf('modelAccess.open') as { allowanceUsd: number }[];

    expect(opened?.allowanceUsd).toBeCloseTo(FIRST_SHARE_USD, SHARE_PRECISION_DIGITS);
  });
});
