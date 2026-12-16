import { describe, expect, it } from 'vitest';

import { REDACTED_PLACEHOLDER } from '../../src/entities/run-constants.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { ANTHROPIC_KEY, finishedMessages, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { EDIT_UNDER_UPPERCASE_GITHUB_PATCH } from '../support/run-patch-fixtures.ts';
import {
  briefRecordingAgent,
  checkFailing,
  checksReturning,
  messagesOf,
  patchesExported,
} from '../support/session-loop-fixtures.ts';

const BLANK_PATCH = '';

describe('workClaimedHeadlessRun: a session that fails is followed by another', () => {
  const db = useMigratedDatabase();

  it('repairs a failed check', async () => {
    const { agent, briefs } = briefRecordingAgent();
    const { claim, run, events } = await runScenario({
      db,
      agent,
      ports: { sandbox: checksReturning({ results: [checkFailing({ outputTail: 'boom' })] }) },
    });

    expect(briefs).toHaveLength(2);
    expect(briefs[1]).toMatchObject({
      kind: 'repair',
      previousFailure: 'Check "tests" failed (exit 1)',
      failedCheck: { name: 'tests', outputTail: expect.stringContaining('boom') as string },
    });
    expect(run?.status).toBe('succeeded');
    expect(messagesOf({ events, type: 'agent_session_started' })).toEqual([
      'Agent session 1',
      'Agent session 2 · repair after a failed check',
    ]);
    expect(messagesOf({ events, type: 'agent_session_ended' })).toEqual([
      'Agent session 1 ended: Check "tests" failed (exit 1)',
    ]);
    expect(events.find(({ type }) => type === 'agent_session_started')?.payload).toEqual({
      sessionNumber: 1,
      kind: 'first',
    });
    expect((await readRunRow({ db, runId: claim.run.id })).sessions_started).toBe(2);
  });

  it('retries after the agent changed nothing', async () => {
    const { agent, briefs } = briefRecordingAgent();
    const { run, events, fake } = await runScenario({
      db,
      agent,
      ports: { sandbox: patchesExported({ patches: [BLANK_PATCH] }) },
    });

    expect(briefs[1]).toEqual({
      kind: 'retry',
      previousFailure: RUN_FAILURES.nothingChanged,
      failedCheck: null,
    });
    expect(run?.status).toBe('succeeded');
    expect(messagesOf({ events, type: 'agent_session_ended' })).toEqual([
      `Agent session 1 ended: ${RUN_FAILURES.nothingChanged}`,
    ]);
    expect(fake.inputsOf('sandbox.runCheck')).toHaveLength(1);
  });

  it('retries after an agent error without exporting a patch', async () => {
    const { agent, briefs } = briefRecordingAgent({
      outcomes: [{ status: 'failed', message: RUN_FAILURES.agentLimit }],
    });
    const { run, fake } = await runScenario({ db, agent });

    expect(briefs[1]).toEqual({
      kind: 'retry',
      previousFailure: RUN_FAILURES.agentLimit,
      failedCheck: null,
    });
    expect(run?.status).toBe('succeeded');
    expect(fake.inputsOf('sandbox.exportPatch')).toHaveLength(1);
  });

  it('the check output reaches the prompt redacted', async () => {
    const { agent, briefs } = briefRecordingAgent();

    await runScenario({
      db,
      agent,
      ports: {
        sandbox: checksReturning({
          results: [checkFailing({ outputTail: `FAIL: key ${ANTHROPIC_KEY} rejected` })],
        }),
      },
    });

    const outputTail = briefs[1]?.failedCheck?.outputTail ?? '';

    expect(outputTail).toContain(REDACTED_PLACEHOLDER);
    expect(outputTail).not.toContain(ANTHROPIC_KEY);
  });

  it('keeps the check output off the timeline', async () => {
    const { events } = await runScenario({
      db,
      ports: { sandbox: checksReturning({ results: [checkFailing({ outputTail: 'boom-xyz' })] }) },
    });

    expect(JSON.stringify(events)).not.toContain('boom-xyz');
  });

  it('.github changes end the run at once', async () => {
    const { agent, briefs } = briefRecordingAgent();
    const { claim, events, fake } = await runScenario({
      db,
      agent,
      ports: { sandbox: patchesExported({ patches: [EDIT_UNDER_UPPERCASE_GITHUB_PATCH] }) },
    });

    expect(briefs).toHaveLength(1);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.githubDirChanged]);
    expect(fake.namesOf()).not.toContain('sandbox.runCheck');
    expect((await readRunRow({ db, runId: claim.run.id })).sessions_started).toBe(1);
  });

  it('runs the checks in a fresh check checkout of base plus the patch', async () => {
    const { claim, fake } = await runScenario({ db });
    const claimDir = `/work/run-${claim.run.id}/claim-1`;

    expect(fake.inputsOf('workspace.resetCheckout')).toEqual([
      { runId: claim.run.id, claimNumber: 1, checkout: 'session' },
      { runId: claim.run.id, claimNumber: 1, checkout: 'check' },
    ]);
    expect(fake.inputsOf('git.cloneLocal')).toMatchObject([
      { sourceDir: `${claimDir}/base`, dir: `${claimDir}/session` },
      { sourceDir: `${claimDir}/base`, dir: `${claimDir}/checks` },
    ]);
    expect(fake.inputsOf('git.applyPatch')).toMatchObject([{ dir: `${claimDir}/checks` }]);
    expect(fake.inputsOf('sandbox.runCheck')).toMatchObject([
      { checkoutPath: `${claimDir}/checks` },
    ]);
  });
});
