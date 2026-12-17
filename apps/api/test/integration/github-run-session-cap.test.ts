import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  WORKER,
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  readEvents,
  readStage,
  runHeadless,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import {
  briefRecordingAgent,
  checkFailing,
  checksReturning,
  messagesOf,
} from '../support/session-loop-fixtures.ts';

const SWEEPER = 'sweeper-1';
const NO_LEASE_MS = 0;
const RESTARTED_CLAIM = 2;
const AGENT_ERROR = { status: 'failed' as const, message: RUN_FAILURES.agentError };

describe('workClaimedHeadlessRun: three agent sessions per run', () => {
  const db = useMigratedDatabase();

  const sweep = () =>
    sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: NO_LEASE_MS, actor: SWEEPER });

  it('gives up after three sessions', async () => {
    const { agent, briefs } = briefRecordingAgent();
    const failing = checkFailing({ rawOutputTail: 'boom' });
    const { claim, events, fake } = await runScenario({
      db,
      agent,
      ports: { sandbox: checksReturning({ results: [failing, failing, failing] }) },
    });

    expect(briefs).toHaveLength(3);
    expect(events.map(({ type }) => type).slice(-2)).toEqual([
      'agent_session_ended',
      'run_finished',
    ]);
    expect(messagesOf({ events, type: 'agent_session_ended' }).at(-1)).toBe(
      'Agent session 3 ended: Check "tests" failed (exit 1)',
    );
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
    expect(fake.namesOf()).not.toContain('git.pushCommit');
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
  });

  it('mixed failures share one cap', async () => {
    const { agent, briefs } = briefRecordingAgent({ outcomes: [AGENT_ERROR] });
    let checksRun = 0;
    const firstClaim = await claimConfiguredRun({ db });
    const sweptMidCheck = fakeRunPorts({
      sandbox: {
        runCheck: async () => {
          checksRun += 1;
          if (checksRun === 1) {
            await sweep();
          }

          return checkFailing();
        },
      },
    });

    expect(await runHeadless({ db, claim: firstClaim, fake: sweptMidCheck, agent })).toBeNull();

    const restarted = await claimNextRun({ db, workerId: WORKER, agent: headlessAgent() });
    const run = await runHeadless({ db, claim: restarted!, fake: sweptMidCheck, agent });
    const events = await readEvents({ db, ticketId: firstClaim.ticket.id });

    expect(restarted?.run.sessionsStarted).toBe(3);
    expect(briefs).toHaveLength(3);
    expect(briefs[2]?.kind).toBe('restart');
    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
    expect(messagesOf({ events, type: 'agent_session_started' })).toEqual([
      'Agent session 1',
      'Agent session 2 · retry after an agent failure',
      'Agent session 3 · restart after the worker stopped',
    ]);
  });

  it('a restarted claim labels its first session restart', async () => {
    const claim = await claimConfiguredRun({ db });

    await db(DbTables.Runs)
      .where({ id: claim.run.id })
      .update({ claim_count: RESTARTED_CLAIM, sessions_started: RESTARTED_CLAIM });

    const restarted = {
      ...claim,
      run: { ...claim.run, claimCount: RESTARTED_CLAIM, sessionsStarted: RESTARTED_CLAIM },
    };
    const { agent, briefs } = briefRecordingAgent();

    await runHeadless({ db, claim: restarted, fake: fakeRunPorts(), agent });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(messagesOf({ events, type: 'agent_session_started' })).toEqual([
      'Agent session 2 · restart after the worker stopped',
    ]);
    expect(briefs[0]).toEqual({ kind: 'restart', previousFailure: null, failedCheck: null });
  });

  it('a session writes nothing after the sweep requeued its run', async () => {
    const { agent, briefs } = briefRecordingAgent({
      during: async () => {
        await sweep();
      },
    });
    const { claim, run, events } = await runScenario({
      db,
      agent,
      ports: { sandbox: checksReturning({ results: [checkFailing()] }) },
    });
    const requeuedAt = events.findIndex(({ type }) => type === 'run_requeued');

    expect(run).toBeNull();
    expect(briefs).toHaveLength(1);
    expect(requeuedAt).toBeGreaterThan(-1);
    expect(events.slice(requeuedAt + 1)).toEqual([]);
    expect((await readRunRow({ db, runId: claim.run.id })).status).toBe('queued');
  });

  it('a failed check after the sweep writes no check event', async () => {
    let swept = false;
    const { claim, run, events } = await runScenario({
      db,
      ports: {
        sandbox: {
          runCheck: async () => {
            if (!swept) {
              swept = true;
              await sweep();
            }

            return checkFailing();
          },
        },
      },
    });
    const requeuedAt = events.findIndex(({ type }) => type === 'run_requeued');

    expect(run).toBeNull();
    expect(events.slice(requeuedAt + 1)).toEqual([]);
    expect((await readRunRow({ db, runId: claim.run.id })).sessions_started).toBe(1);
  });
});
