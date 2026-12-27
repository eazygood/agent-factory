import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { buildPublishCommit } from '../../src/managers/github/run-pipeline/publish-commit.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { fakeBranchRemote, TESTED_TREE } from '../support/fake-branch-remote.ts';
import { BASE_COMMIT, BOT, fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, finishedMessages, WORKER } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  BRANCH,
  PUBLISH_TOKEN,
  claimFollowingRun,
  preparedFor,
  publishClaim,
  publishContext,
} from '../support/publish-branch-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const SECOND_TREE = 'beef'.repeat(10);
const OTHER_TREE = 'cafe'.repeat(10);

const changeOf = () => ({ patch: 'diff --git a/x b/x\n', testedTree: TESTED_TREE, reports: [] });

describe('workClaimedHeadlessRun: one branch per issue, never forced', () => {
  const db = useMigratedDatabase();

  const pushedBy = async ({ runId }: { runId: number }) =>
    (await readRunRow({ db, runId }))['pushed_commits'] as string[];

  it('first publish creates factory/issue-12 from the base', async () => {
    const remote = fakeBranchRemote();
    const claim = await claimConfiguredRun({ db });
    const { run, fake } = await publishClaim({ db, claim, remote });
    const [pushed] = remote.pushes;

    expect(run).toMatchObject({ status: 'succeeded', branch: BRANCH });
    expect(remote.commit(pushed!.commit)).toMatchObject({
      parents: [BASE_COMMIT],
      tree: TESTED_TREE,
      author: BOT,
    });
    expect(fake.inputsOf('git.pushCommit')).toMatchObject([
      { commit: pushed!.commit, branch: BRANCH, token: PUBLISH_TOKEN },
    ]);
    expect(fake.namesOf().filter((name) => name.includes('push'))).toEqual(['git.pushCommit']);
    expect(await pushedBy({ runId: claim.run.id })).toEqual([pushed!.commit]);
  });

  it('a second run merges onto the existing branch', async () => {
    const remote = fakeBranchRemote();
    const first = await claimConfiguredRun({ db });

    await publishClaim({ db, claim: first, remote });

    const [firstTip] = remote.pushes.map(({ commit }) => commit);
    const second = await claimFollowingRun({ db, ticketId: first.ticket.id });
    const { run } = await publishClaim({
      db,
      claim: second,
      remote,
      git: { applyPatch: () => Promise.resolve(SECOND_TREE) },
    });
    const secondTip = remote.tip()!;

    expect(run?.status).toBe('succeeded');
    expect(remote.commit(secondTip)).toMatchObject({
      parents: [firstTip, BASE_COMMIT],
      tree: SECOND_TREE,
    });
    expect(remote.pushes).toHaveLength(2);
    expect(await pushedBy({ runId: second.run.id })).toEqual([secondTip]);
  });

  it('refuses a branch that got commits the factory did not make during the run', async () => {
    const remote = fakeBranchRemote();
    let foreign = '';
    const claim = await claimConfiguredRun({ db });
    const { run, events, fake } = await publishClaim({
      db,
      claim,
      remote,
      git: {
        applyPatch: () => {
          foreign ||= remote.land({ parents: [BASE_COMMIT], tree: OTHER_TREE });

          return Promise.resolve(TESTED_TREE);
        },
      },
    });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.foreignCommits]);
    expect(remote.pushes).toEqual([]);
    expect(remote.tip()).toBe(foreign);
    expect(fake.namesOf()).not.toContain('git.createCommitFromTree');
    expect(fake.namesOf()).not.toContain('git.pushCommit');
    expect(fake.namesOf()).not.toContain('github.openPullRequest');
    expect(await pushedBy({ runId: claim.run.id })).toEqual([]);
  });

  it('a crash between recording and pushing does not block the next run', async () => {
    const remote = fakeBranchRemote();
    const earlier = remote.land({ parents: [BASE_COMMIT], tree: OTHER_TREE });
    const first = await claimConfiguredRun({ db });

    await runManager.appendPushedCommit({
      db,
      runId: first.run.id,
      workerId: WORKER,
      commit: earlier,
    });

    const crashed = await publishClaim({
      db,
      claim: first,
      remote,
      git: { pushCommit: () => Promise.reject(new Error('connection reset')) },
    });
    const [unpushed] = (await pushedBy({ runId: first.run.id })).slice(1);
    const second = await claimFollowingRun({ db, ticketId: first.ticket.id });
    const { run } = await publishClaim({ db, claim: second, remote });

    expect(finishedMessages({ events: crashed.events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(unpushed).toBeDefined();
    expect(run?.status).toBe('succeeded');
    expect(remote.pushes).toHaveLength(1);
    expect(remote.tip()).not.toBe(unpushed);
    expect(remote.commit(remote.tip()!)?.parents).toEqual([earlier, BASE_COMMIT]);
  });

  it('a push that landed but timed out is recognised', async () => {
    const remote = fakeBranchRemote();
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      git: {
        ...remote.git,
        pushCommit: async (input) => {
          await remote.push(input);

          throw new Error('timed out');
        },
      },
    });
    const ctx = await publishContext({ db, claim, fake });
    const input = {
      ctx,
      prepared: preparedFor({ claim }),
      change: changeOf(),
      token: PUBLISH_TOKEN,
    };
    const first = await buildPublishCommit(input);

    await expect(
      fake.ports.git.pushCommit({
        dir: input.prepared.publishPath,
        commit: first.outcome === 'done' ? first.value : '',
        branch: BRANCH,
        token: PUBLISH_TOKEN,
      }),
    ).rejects.toThrow('timed out');

    const retry = await buildPublishCommit(input);

    expect(retry).toEqual(first);
    expect(remote.commitCount()).toBe(1);
    expect(await pushedBy({ runId: claim.run.id })).toEqual([remote.tip()]);
  });

  it('the pushed tree is exactly what the checks ran on', async () => {
    const remote = fakeBranchRemote();
    const claim = await claimConfiguredRun({ db });
    const { run, events, fake } = await publishClaim({
      db,
      claim,
      remote,
      git: {
        applyPatch: ({ dir }) =>
          Promise.resolve(dir.endsWith('/publish') ? OTHER_TREE : TESTED_TREE),
      },
    });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(JSON.stringify(events)).not.toContain('tree mismatch');
    expect(fake.lines.join('\n')).toContain('tree mismatch');
    expect(fake.namesOf()).not.toContain('git.createCommitFromTree');
    expect(remote.pushes).toEqual([]);
    expect(await pushedBy({ runId: claim.run.id })).toEqual([]);
  });
});
