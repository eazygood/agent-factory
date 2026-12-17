import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { finishedMessages, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { EDIT_UNDER_UPPERCASE_GITHUB_PATCH } from '../support/run-patch-fixtures.ts';
import { messagesOf } from '../support/session-loop-fixtures.ts';

const BLANK_PATCH = '  \n';

const patchReturning = ({ patch }: { patch: string }) => ({
  sandbox: { exportPatch: () => Promise.resolve(patch) },
});

// The patch is taken before any check runs, so files a check leaves behind never reach the PR.
describe('workClaimedHeadlessRun: the patch is exported before the checks', () => {
  const db = useMigratedDatabase();

  it('exports the patch before the first check runs', async () => {
    const { run, fake } = await runScenario({ db });
    const names = fake.namesOf();

    expect(run?.status).toBe('succeeded');
    expect(names.indexOf('sandbox.exportPatch')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('sandbox.exportPatch')).toBeLessThan(names.indexOf('sandbox.runCheck'));
  });

  it('retries a blank patch without running a check, and gives up at the cap', async () => {
    const { events, fake } = await runScenario({
      db,
      ports: patchReturning({ patch: BLANK_PATCH }),
    });

    expect(messagesOf({ events, type: 'agent_session_ended' })).toEqual([
      `Agent session 1 ended: ${RUN_FAILURES.nothingChanged}`,
      `Agent session 2 ended: ${RUN_FAILURES.nothingChanged}`,
      `Agent session 3 ended: ${RUN_FAILURES.nothingChanged}`,
    ]);
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
    expect(fake.namesOf()).not.toContain('sandbox.runCheck');
    expect(events.filter(({ type }) => type === 'check_ran')).toEqual([]);
  });

  it('refuses a patch under .github/ without running a check', async () => {
    const { events, fake } = await runScenario({
      db,
      ports: patchReturning({ patch: EDIT_UNDER_UPPERCASE_GITHUB_PATCH }),
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.githubDirChanged]);
    expect(fake.namesOf()).not.toContain('sandbox.runCheck');
    expect(events.filter(({ type }) => type === 'check_ran')).toEqual([]);
  });
});
