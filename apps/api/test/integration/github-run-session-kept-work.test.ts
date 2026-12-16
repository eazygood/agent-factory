import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  readEvents,
  runHeadless,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { EDIT_PATCH, EDIT_UNDER_UPPERCASE_GITHUB_PATCH } from '../support/run-patch-fixtures.ts';
import { briefRecordingAgent, patchesExported } from '../support/session-loop-fixtures.ts';

const TIME_LIMIT = { status: 'failed' as const, message: RUN_FAILURES.agentLimit };
const AGENT_ERROR = { status: 'failed' as const, message: RUN_FAILURES.agentError };
const EXPORT_ERROR = 'fatal: Unable to create index.lock-xyz: File exists';

const retryAfter = ({ failure }: { failure: string }) => ({
  kind: 'retry',
  previousFailure: failure,
  failedCheck: null,
});

const failingExport = () => Promise.reject(new Error(EXPORT_ERROR));

// A retry after a time limit keeps what the limit cut short; after any other agent failure it
// has nothing to keep. The kept patch is only carried: it is never checked or published unless a
// later session finishes cleanly and exports its own patch.
describe('workClaimedHeadlessRun: work a time limit left behind', () => {
  const db = useMigratedDatabase();

  it("starts the retry from base plus the time-limited session's patch", async () => {
    const { agent, briefs } = briefRecordingAgent({ outcomes: [TIME_LIMIT] });
    const { claim, run, fake } = await runScenario({ db, agent });
    const claimDir = `/work/run-${claim.run.id}/claim-1`;

    expect(briefs[1]).toEqual(retryAfter({ failure: RUN_FAILURES.agentLimit }));
    expect(fake.inputsOf('sandbox.exportPatch')).toHaveLength(2);
    expect(fake.inputsOf('git.applyPatch')).toMatchObject([
      { dir: `${claimDir}/session`, patch: EDIT_PATCH },
      { dir: `${claimDir}/checks`, patch: EDIT_PATCH },
      { dir: `${claimDir}/publish`, patch: EDIT_PATCH },
    ]);
    expect(run?.status).toBe('succeeded');
  });

  it('keeps the time-limited patch through a later session that exports nothing', async () => {
    const { agent, briefs } = briefRecordingAgent({ outcomes: [TIME_LIMIT, AGENT_ERROR] });
    const { claim, fake } = await runScenario({ db, agent });
    const sessionDir = `/work/run-${claim.run.id}/claim-1/session`;

    expect(briefs[2]).toEqual(retryAfter({ failure: RUN_FAILURES.agentError }));
    expect(fake.inputsOf('git.applyPatch')).toMatchObject([
      { dir: sessionDir, patch: EDIT_PATCH },
      { dir: sessionDir, patch: EDIT_PATCH },
      { dir: expect.stringContaining('/checks') as string },
      { dir: expect.stringContaining('/publish') as string },
    ]);
  });

  it('never checks or publishes the work of sessions that all hit the limit', async () => {
    const { agent } = briefRecordingAgent({ outcomes: [TIME_LIMIT, TIME_LIMIT, TIME_LIMIT] });
    const { events, fake } = await runScenario({ db, agent });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
    expect(fake.namesOf()).not.toContain('sandbox.runCheck');
    expect(fake.namesOf()).not.toContain('git.createCommitFromTree');
    expect(fake.namesOf()).not.toContain('git.pushCommit');
  });

  it('still retries when the export after the limit fails, naming the cause only in the log', async () => {
    let exports = 0;
    const { agent, briefs } = briefRecordingAgent({ outcomes: [TIME_LIMIT] });
    const { claim, run, events, fake } = await runScenario({
      db,
      agent,
      ports: {
        sandbox: {
          exportPatch: () => {
            exports += 1;

            return exports === 1 ? failingExport() : Promise.resolve(EDIT_PATCH);
          },
        },
      },
    });

    expect(run?.status).toBe('succeeded');
    expect(briefs[1]).toEqual(retryAfter({ failure: RUN_FAILURES.agentLimit }));
    expect(fake.inputsOf('git.applyPatch')).toMatchObject([
      { dir: `/work/run-${claim.run.id}/claim-1/checks` },
      { dir: `/work/run-${claim.run.id}/claim-1/publish` },
    ]);
    expect(JSON.stringify(events)).not.toContain(EXPORT_ERROR);
    expect(JSON.stringify(events)).not.toContain(RUN_FAILURES.publishFailed);
    expect(fake.lines.join('\n')).toContain(EXPORT_ERROR);
  });

  it('keeps nothing after a plain agent error', async () => {
    const { agent, briefs } = briefRecordingAgent({ outcomes: [AGENT_ERROR] });
    const { claim, run, fake } = await runScenario({ db, agent });

    expect(briefs[1]).toEqual(retryAfter({ failure: RUN_FAILURES.agentError }));
    expect(fake.inputsOf('sandbox.exportPatch')).toHaveLength(1);
    expect(fake.inputsOf('git.applyPatch')).toMatchObject([
      { dir: `/work/run-${claim.run.id}/claim-1/checks` },
      { dir: `/work/run-${claim.run.id}/claim-1/publish` },
    ]);
    expect(run?.status).toBe('succeeded');
  });

  it('ends the run at once when the time-limited work touches .github/', async () => {
    const { agent, briefs } = briefRecordingAgent({ outcomes: [TIME_LIMIT] });
    const { claim, events, fake } = await runScenario({
      db,
      agent,
      ports: { sandbox: patchesExported({ patches: [EDIT_UNDER_UPPERCASE_GITHUB_PATCH] }) },
    });

    expect(briefs).toHaveLength(1);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.githubDirChanged]);
    expect(fake.namesOf()).not.toContain('git.applyPatch');
    expect((await readRunRow({ db, runId: claim.run.id })).sessions_started).toBe(1);
  });

  it('ends as stopped by the operator when the stop lands during that export', async () => {
    const controller = new AbortController();
    const { agent, briefs } = briefRecordingAgent({ outcomes: [TIME_LIMIT] });
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      sandbox: {
        exportPatch: () => {
          controller.abort();

          return failingExport();
        },
      },
    });

    const run = await runHeadless({ db, claim, fake, agent, signal: controller.signal });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run?.status).toBe('failed');
    expect(briefs).toHaveLength(1);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
  });
});
