import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { defaultBranchMovingAfterCheckout } from '../support/fake-moving-branch.ts';
import { BASE_COMMIT } from '../support/fake-run-ports.ts';
import { finishedMessages, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const CAUSE_TEXT = 'not a commit: ghs_leaked_by_git_stderr';

describe('workClaimedHeadlessRun: the publish branch starts at the commit the checks ran on', () => {
  const db = useMigratedDatabase();

  it('still publishes when the default branch moved during the run', async () => {
    const moving = defaultBranchMovingAfterCheckout();
    const { claim, run, events, fake, branch } = await runScenario({
      db,
      ports: { git: moving.git },
    });

    expect(run).toMatchObject({ status: 'succeeded', branch, pullRequestNumber: 42 });
    expect(finishedMessages({ events })).toHaveLength(1);
    expect(fake.inputsOf('git.createBranch')[0]).toMatchObject({
      dir: `/work/run-${claim.run.id}/claim-1/publish`,
      branch,
      startPoint: BASE_COMMIT,
    });
    expect(fake.inputsOf('git.createCommitFromTree')).toMatchObject([{ parents: [BASE_COMMIT] }]);
    expect(fake.inputsOf('git.changedPaths')[0]).toMatchObject({ base: BASE_COMMIT });
    expect(fake.inputsOf('git.pushCommit')).toMatchObject([{ branch }]);
  });

  it('opens the pull request from that branch against the default branch', async () => {
    const moving = defaultBranchMovingAfterCheckout();
    const { fake, branch } = await runScenario({ db, ports: { git: moving.git } });

    expect(fake.inputsOf('git.cloneBranch')).toMatchObject([
      { branch: 'main' },
      { branch: 'main' },
    ]);
    expect(fake.inputsOf('github.openPullRequest')).toMatchObject([{ head: branch, base: 'main' }]);
  });

  it('fails with the fixed message and names the cause only in the log when the base is missing', async () => {
    const { run, events, fake } = await runScenario({
      db,
      ports: {
        git: {
          createBranch: ({ startPoint }) =>
            startPoint === undefined ? Promise.resolve() : Promise.reject(new Error(CAUSE_TEXT)),
        },
      },
    });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(JSON.stringify(events)).not.toContain(CAUSE_TEXT);
    expect(fake.lines.join('\n')).toContain(CAUSE_TEXT);
    expect(fake.namesOf()).not.toContain('git.createCommitFromTree');
    expect(fake.namesOf()).not.toContain('git.pushCommit');
    expect(fake.namesOf()).not.toContain('workspace.remove');
  });

  it('refuses a publish clone that did not end up on the commit the checks ran on', async () => {
    const moving = defaultBranchMovingAfterCheckout();
    const { events, fake } = await runScenario({
      db,
      ports: { git: { ...moving.git, createBranch: () => Promise.resolve() } },
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(fake.lines.join('\n')).toContain('not on the commit the checks ran against');
    expect(fake.namesOf()).not.toContain('git.createCommitFromTree');
    expect(fake.namesOf()).not.toContain('git.pushCommit');
  });
});
