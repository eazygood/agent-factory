import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { PUBLISH_ATTEMPTS } from '../../src/entities/run-constants.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { fakeBranchRemote } from '../support/fake-branch-remote.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { recordingWaits } from '../support/fake-waits.ts';
import { fakeWorkspaceDirs } from '../support/fake-workspace-dirs.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  readEvents,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { BACKOFF_MS, FAILURE_TEXT, failing, rejecting } from '../support/publish-retry-fixtures.ts';
import { publishClaim } from '../support/publish-branch-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

describe('workClaimedHeadlessRun: what a publish retry starts from', () => {
  const db = useMigratedDatabase();

  it('starts every try from an empty publish directory', async () => {
    const claim = await claimConfiguredRun({ db });
    const { publishPath } = fakeWorkspaceDirs({
      runId: claim.run.id,
      claimNumber: claim.run.claimCount,
    });
    const occupied = new Set<string>();
    const fake = fakeRunPorts({
      workspace: {
        resetCheckout: ({ checkout }) => {
          if (checkout === 'publish') {
            occupied.delete(publishPath);
          }

          return Promise.resolve();
        },
      },
      git: {
        cloneBranch: ({ dir }) => {
          if (occupied.has(dir)) {
            return Promise.reject(new Error('destination path already exists and is not empty'));
          }

          occupied.add(dir);

          return Promise.resolve();
        },
        pushCommit: failing({ times: 2 }),
      },
    });
    const run = await runHeadless({ db, claim, fake });

    expect(run?.status).toBe('succeeded');
    const clones = fake.inputsOf('git.cloneBranch') as { dir: string }[];

    expect(clones.filter(({ dir }) => dir === publishPath)).toHaveLength(3);
  });

  it('does not commit twice when an earlier push landed before it failed', async () => {
    const waits = recordingWaits();
    const remote = fakeBranchRemote();
    const claim = await claimConfiguredRun({ db });
    let pushes = 0;
    const { run, fake } = await publishClaim({
      db,
      claim,
      remote,
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
      git: {
        pushCommit: async (input) => {
          await remote.push(input);
          pushes += 1;

          if (pushes === 1) {
            throw new Error('timed out');
          }
        },
      },
    });

    expect(run?.status).toBe('succeeded');
    expect(waits.delays).toEqual([BACKOFF_MS[0]]);
    expect(remote.commitCount()).toBe(1);
    expect(fake.inputsOf('git.createCommitFromTree')).toHaveLength(1);
    expect((await readRunRow({ db, runId: claim.run.id }))['pushed_commits']).toEqual([
      remote.tip(),
    ]);
  });

  it('does not try again once the sweep has taken the run', async () => {
    const waits = recordingWaits();
    const claim = await claimConfiguredRun({ db });
    const sweep = () =>
      sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: 0, actor: 'sweeper-1' });
    const fake = fakeRunPorts({
      git: {
        pushCommit: async () => {
          await sweep();

          throw new Error(FAILURE_TEXT);
        },
      },
    });
    const run = await runHeadless({
      db,
      claim,
      fake,
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run).toBeNull();
    expect(fake.inputsOf('git.pushCommit')).toHaveLength(1);
    expect(finishedMessages({ events })).toEqual([]);
  });

  it('ends as stopped by the operator when a stop cuts the wait short', async () => {
    const controller = new AbortController();
    const waits: number[] = [];
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({ git: { pushCommit: rejecting } });
    const run = await runHeadless({
      db,
      claim,
      fake,
      signal: controller.signal,
      waitBeforeNextAttempt: ({ delayMs }) => {
        waits.push(delayMs);
        controller.abort();

        return Promise.resolve();
      },
    });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
    expect(waits).toEqual([BACKOFF_MS[0]]);
    expect(fake.inputsOf('git.pushCommit')).toHaveLength(1);
  });

  it('ends as stopped by the operator when a stop lands during the last try', async () => {
    const controller = new AbortController();
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      git: {
        pushCommit: () => {
          if (fake.inputsOf('git.pushCommit').length === PUBLISH_ATTEMPTS) {
            controller.abort();
          }

          return rejecting();
        },
      },
    });
    const run = await runHeadless({ db, claim, fake, signal: controller.signal });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
    expect(fake.inputsOf('git.pushCommit')).toHaveLength(PUBLISH_ATTEMPTS);
  });
});
