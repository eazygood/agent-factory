import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  readEvents,
  readStage,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { EDIT_PATCH } from '../support/run-patch-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

describe('workClaimedHeadlessRun: an operator stop while publishing', () => {
  const db = useMigratedDatabase();

  // `ports` builds the fakes and is handed `stop`, so a fake can stop the run from inside the
  // call the manager is awaiting, after the last check the manager made before it.
  const runWithStop = async ({
    ports,
  }: {
    ports: (input: { stop: () => void }) => Parameters<typeof fakeRunPorts>[0];
  }) => {
    const claim = await claimConfiguredRun({ db });
    const controller = new AbortController();
    const fake = fakeRunPorts(ports({ stop: () => controller.abort() }));
    const run = await runHeadless({ db, claim, fake, signal: controller.signal });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    return { claim, controller, fake, run, events };
  };

  const expectStopped = async ({
    claim,
    fake,
    run,
    events,
  }: Awaited<ReturnType<typeof runWithStop>>) => {
    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.stoppedByOperator]);
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
    expect(fake.namesOf()).not.toContain('github.openPullRequest');
    expect(fake.namesOf()).not.toContain('github.requestReview');
    expect(fake.namesOf()).not.toContain('workspace.remove');
    expect(events.map(({ type }) => type)).not.toContain('pull_request_opened');
  };

  it('gives the patch export the run signal', async () => {
    const { controller, fake } = await runWithStop({ ports: () => ({}) });

    expect(fake.inputsOf('sandbox.exportPatch')).toEqual([
      expect.objectContaining({ signal: controller.signal }),
    ]);
  });

  it('gives the bot identity lookup the run signal', async () => {
    const { controller, fake } = await runWithStop({ ports: () => ({}) });
    const [lookup] = fake.inputsOf('github.botIdentity') as [{ signal?: AbortSignal }];

    expect(fake.inputsOf('github.botIdentity')).toHaveLength(1);
    expect(lookup.signal).toBe(controller.signal);
  });

  it('stops before the patch is read, cloned or applied when the stop lands during the export', async () => {
    const stopped = await runWithStop({
      ports: ({ stop }) => ({
        sandbox: {
          exportPatch: () => {
            stop();

            return Promise.resolve(EDIT_PATCH);
          },
        },
      }),
    });

    await expectStopped(stopped);
    expect(stopped.fake.namesOf()).not.toContain('git.exportPatchPaths');
    expect(stopped.fake.inputsOf('github.mintInstallationToken')).toHaveLength(1);
    expect(stopped.fake.inputsOf('git.cloneBranch')).toHaveLength(1);
    expect(stopped.fake.namesOf()).not.toContain('git.applyAndCommit');
    expect(stopped.fake.namesOf()).not.toContain('git.pushBranch');
  });

  it('pushes nothing when the stop lands while the patch is applied and committed', async () => {
    const stopped = await runWithStop({
      ports: ({ stop }) => ({
        git: {
          applyAndCommit: () => {
            stop();

            return Promise.resolve('committed');
          },
        },
      }),
    });

    await expectStopped(stopped);
    expect(stopped.fake.namesOf()).toContain('git.applyAndCommit');
    expect(stopped.fake.namesOf()).not.toContain('git.pushBranch');
  });

  it('opens no pull request when the stop lands during the push, and names the branch', async () => {
    const stopped = await runWithStop({
      ports: ({ stop }) => ({
        git: {
          pushBranch: () => {
            stop();

            return Promise.resolve();
          },
        },
      }),
    });
    const branch = `factory/issue-12-run-${stopped.claim.run.id}`;

    await expectStopped(stopped);
    expect(stopped.fake.lines).toContain(`Pushed branch ${branch}`);
    expect(await readRunRow({ db, runId: stopped.claim.run.id })).toMatchObject({
      status: 'failed',
      branch,
      pull_request_number: null,
    });
  });
});
