import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import {
  BASE_COMMIT,
  BOT,
  ISSUE,
  MERGE_COMMIT,
  PULL_REQUEST,
  TREE_HASH,
} from '../support/fake-run-ports.ts';
import { finishedMessages, readStage, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { EDIT_PATCH } from '../support/run-patch-fixtures.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const PUBLISH_TOKEN = 'ghs_minted_token_2';
const SUBJECT_LIMIT = 72;

describe('workClaimedHeadlessRun: publish', () => {
  const db = useMigratedDatabase();

  it('pushes, opens the pull request, asks the owner to review and finishes the run', async () => {
    const { claim, fake, run, events, branch } = await runScenario({ db });
    const runId = claim.run.id;
    const opened = fake.inputsOf('github.openPullRequest')[0] as { body: string };

    expect(run).toMatchObject({ status: 'succeeded', branch, pullRequestNumber: 42 });
    expect(await readRunRow({ db, runId })).toMatchObject({
      status: 'succeeded',
      pull_request_url: PULL_REQUEST.url,
      worker_id: 'headless-a1f3',
    });
    expect(fake.inputsOf('git.pushCommit')).toMatchObject([
      {
        dir: `/work/run-${runId}/claim-1/publish`,
        commit: MERGE_COMMIT,
        branch,
        token: PUBLISH_TOKEN,
      },
    ]);
    expect(fake.inputsOf('git.pushCommit')[0]).toHaveProperty('signal');
    expect((await readRunRow({ db, runId }))['pushed_commits']).toEqual([MERGE_COMMIT]);
    expect(opened).toMatchObject({
      token: PUBLISH_TOKEN,
      repo: 'factory-owner/gamma',
      head: branch,
      base: 'main',
      title: ISSUE.title,
    });
    expect(opened.body).toContain('- tests: exit 0');
    expect(opened.body).toContain('Checks were run by Agent Factory on headless-a1f3.');
    expect(opened.body).toContain('Closes #12');
    expect(fake.inputsOf('github.requestReview')[0]).toMatchObject({
      number: 42,
      reviewer: 'factory-owner',
      token: PUBLISH_TOKEN,
    });
    expect(fake.inputsOf('workspace.remove')).toEqual([{ runId }]);
    expect(fake.logState.closed).toBe(true);
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('review');
    expect(events.map(({ type }) => type)).toEqual([
      'ticket_created',
      'run_queued',
      'run_claimed',
      'agent_session_started',
      'check_ran',
      'pull_request_opened',
      'run_finished',
    ]);
    expect(events.find(({ type }) => type === 'pull_request_opened')?.payload).toEqual({
      url: PULL_REQUEST.url,
      number: 42,
      source: 'worker',
    });
  });

  it('applies the patch to a fresh clone of the commit the checks ran against', async () => {
    const { claim, fake } = await runScenario({ db });
    const runId = claim.run.id;
    const gitCalls = fake.namesOf().filter((name) => name.startsWith('git.'));

    expect(gitCalls).toEqual([
      'git.cloneBranch',
      'git.headCommit',
      'git.readFileAtCommit',
      'git.fetchRemoteBranch',
      'git.cloneLocal',
      'git.exportPatchPaths',
      'git.cloneLocal',
      'git.applyPatch',
      'git.cloneBranch',
      'git.createBranch',
      'git.headCommit',
      'git.applyPatch',
      'git.fetchRemoteBranch',
      'git.createCommitFromTree',
      'git.changedPaths',
      'git.pushCommit',
    ]);
    expect(fake.inputsOf('sandbox.exportPatch')).toEqual([
      {
        runId,
        sessionCheckoutPath: `/work/run-${runId}/claim-1/session`,
        baseCommit: BASE_COMMIT,
        signal: expect.any(AbortSignal) as AbortSignal,
      },
    ]);
    expect(fake.inputsOf('git.createBranch')[0]).toMatchObject({ startPoint: BASE_COMMIT });
    expect(fake.inputsOf('git.cloneBranch')[1]).toMatchObject({
      dir: `/work/run-${runId}/claim-1/publish`,
    });
    expect(fake.inputsOf('git.applyPatch')[1]).toMatchObject({
      dir: `/work/run-${runId}/claim-1/publish`,
      patch: EDIT_PATCH,
    });
    expect(fake.inputsOf('git.createCommitFromTree')[0]).toMatchObject({
      dir: `/work/run-${runId}/claim-1/publish`,
      tree: TREE_HASH,
      parents: [BASE_COMMIT],
      author: BOT,
    });
  });

  it('commits as the bot with the issue number and a one-line title cut to the limit', async () => {
    const title = `Preserve\n  input   order ${'in a very long title '.repeat(6)}`;
    const { fake } = await runScenario({ db, title });
    const { message } = fake.inputsOf('git.createCommitFromTree')[0] as { message: string };

    expect(message).toHaveLength(SUBJECT_LIMIT);
    expect(message.startsWith('12: Preserve input order in a very long title')).toBe(true);
    expect(message).not.toMatch(/\s{2}|\n/);
  });

  it('adds the token minted for publishing to the log secrets before it is used', async () => {
    const { fake } = await runScenario({ db });
    const names = fake.calls.map(
      ({ name, input }) => `${name}:${typeof input === 'string' ? input : ''}`,
    );
    const secretAt = names.indexOf(`log.addSecret:${PUBLISH_TOKEN}`);

    expect(fake.secrets).toEqual([
      'sk-ant-api03-integration-key',
      'ghs_minted_token_1',
      PUBLISH_TOKEN,
    ]);
    expect(secretAt).toBeGreaterThan(names.indexOf('github.mintInstallationToken:'));
    expect(secretAt).toBeLessThan(names.lastIndexOf('git.cloneBranch:'));
    expect(secretAt).toBeLessThan(names.indexOf('git.pushCommit:'));
  });

  it('gives up without publishing when every exported patch is blank', async () => {
    const { fake, run, events } = await runScenario({
      db,
      ports: { sandbox: { exportPatch: () => Promise.resolve('  \n') } },
    });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.gaveUp]);
    expect(fake.inputsOf('github.mintInstallationToken')).toHaveLength(1);
    expect(fake.namesOf()).not.toContain('git.pushCommit');
    expect(fake.namesOf()).not.toContain('workspace.remove');
  });

  it('fails as changed nothing when the commit differs from the base in no path', async () => {
    const { claim, fake, events } = await runScenario({
      db,
      ports: { git: { changedPaths: () => Promise.resolve([]) } },
    });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.nothingChanged]);
    expect(fake.namesOf()).not.toContain('git.pushCommit');
    expect((await readRunRow({ db, runId: claim.run.id }))['pushed_commits']).toEqual([]);
  });
});
