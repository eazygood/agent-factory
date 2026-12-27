import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { EMPTY_CONVERSATION } from '../../src/entities/run-conversation.ts';
import { NO_CLAIM_TRACE } from '../../src/entities/run-tracing.ts';
import { NO_GATE } from '../../src/managers/github/run-pipeline/gate-guard.ts';
import type {
  Prepared,
  RunContext,
  WaitBeforeNextAttempt,
} from '../../src/managers/github/run-pipeline/context.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { claimNextRun, type ClaimedRun } from '../../src/managers/worker-manager.ts';
import type { FakeBranchRemote } from './fake-branch-remote.ts';
import { BASE_COMMIT, DEFAULT_BRANCH, fakeRunPorts, type FakeRunPorts } from './fake-run-ports.ts';
import { instantWait } from './fake-waits.ts';
import { fakeWorkspaceDirs } from './fake-workspace-dirs.ts';
import {
  OWNER,
  WORKER,
  capturingLogger,
  headlessAgent,
  readEvents,
  runHeadless,
} from './github-run-fixtures.ts';

type GitOverrides = NonNullable<Parameters<typeof fakeRunPorts>[0]>['git'];

export const PUBLISH_TOKEN = 'ghs_minted_token_2';
export const BRANCH = 'factory/issue-12';

// The run the retry of a ticket gets: a new run, claimed by the same worker.
export const claimFollowingRun = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<ClaimedRun> => {
  await runManager.createOne({ db, ticketId, agent: HEADLESS_AGENT_NAME });

  return (await claimNextRun({ db, workerId: WORKER, agent: headlessAgent() }))!;
};

// One claimed run, worked to its end against the remote. `git` replaces single operations.
export const publishClaim = async ({
  db,
  claim,
  remote,
  git,
  waitBeforeNextAttempt,
}: {
  db: Knex;
  claim: ClaimedRun;
  remote: FakeBranchRemote;
  git?: GitOverrides;
  waitBeforeNextAttempt?: WaitBeforeNextAttempt;
}) => {
  const fake = fakeRunPorts({ git: { ...remote.git, ...git } });
  const run = await runHeadless({ db, claim, fake, waitBeforeNextAttempt });

  return { fake, run, events: await readEvents({ db, ticketId: claim.ticket.id }) };
};

export const preparedFor = ({ claim }: { claim: ClaimedRun }): Prepared => ({
  ...fakeWorkspaceDirs({ runId: claim.run.id, claimNumber: claim.run.claimCount }),
  baseCommit: BASE_COMMIT,
  defaultBranch: DEFAULT_BRANCH,
  branch: BRANCH,
  protectedPaths: [],
  startingPatch: null,
  reviewedTree: null,
  merge: null,
  conversation: EMPTY_CONVERSATION,
});

// What the pipeline hands the publish step, for a test that calls it without the rest.
export const publishContext = async ({
  db,
  claim,
  fake,
}: {
  db: Knex;
  claim: ClaimedRun;
  fake: FakeRunPorts;
}): Promise<RunContext> => {
  const repo = (await repoManager.findOne({ db, repoId: claim.ticket.repoId }))!;
  const { signal } = new AbortController();

  return {
    db,
    claim,
    repo,
    ports: fake.ports,
    workerId: WORKER,
    owner: OWNER,
    signal,
    limits: { signal },
    logger: capturingLogger(),
    runLog: fake.log,
    trace: NO_CLAIM_TRACE,
    gate: NO_GATE,
    waitBeforeNextAttempt: instantWait,
  };
};
