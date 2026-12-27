import type { Knex } from 'knex';

import { EMPTY_CONVERSATION } from '../../src/entities/run-conversation.ts';
import {
  FIRST_SESSION_BRIEF,
  type CodingAgent,
  type SessionBrief,
} from '../../src/entities/coding-agent.ts';
import { EMPTY_USAGE, type ModelUsage } from '../../src/entities/model-usage.ts';
import type { ModelAccessPort } from '../../src/entities/run-ports.ts';
import { NO_CLAIM_TRACE } from '../../src/entities/run-tracing.ts';
import { NO_GATE } from '../../src/managers/github/run-pipeline/gate-guard.ts';
import type { Run } from '../../src/entities/run.ts';
import type { Prepared, RunContext } from '../../src/managers/github/run-pipeline/context.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import type { ClaimedRun } from '../../src/managers/worker-manager.ts';
import { capturingLogger, headlessAgent, OWNER, WORKER } from './github-run-fixtures.ts';
import { BASE_COMMIT, DEFAULT_BRANCH, type FakeRunPorts } from './fake-run-ports.ts';
import { instantWait } from './fake-waits.ts';
import { fakeWorkspaceDirs } from './fake-workspace-dirs.ts';

// What the model proxy would hand the agent in place of the real key.
export const STAND_IN = 'sk-factory-stand-in-4d1e90';

export const LIVE_USAGE: ModelUsage = {
  ...EMPTY_USAGE,
  inputTokens: 400,
  outputTokens: 100,
  modelCalls: 1,
  models: ['claude-sonnet-5-5'],
  cost: 0.0027,
};

export const FINAL_USAGE: ModelUsage = {
  ...LIVE_USAGE,
  inputTokens: 1_200,
  outputTokens: 300,
  modelCalls: 2,
  cost: 0.0081,
};

export type FakeModelAccess = {
  port: ModelAccessPort;
  // What the proxy does when a call finishes: it hands the session's running totals to `onUsage`.
  emit: (usage: ModelUsage) => void;
};

export const fakeModelAccess = ({
  final = FINAL_USAGE,
  lateUsage = null,
}: {
  final?: ModelUsage;
  // Offered from inside `close`, as a call that was still finishing when the session closed.
  lateUsage?: ModelUsage | null;
} = {}): FakeModelAccess => {
  let onUsage: (usage: ModelUsage) => void = () => undefined;

  return {
    emit: (usage) => {
      onUsage(usage);
    },
    port: {
      open: (input) => {
        onUsage = input.onUsage;

        return { env: { ANTHROPIC_API_KEY: STAND_IN }, billing: 'api_key', secrets: [STAND_IN] };
      },
      close: () => {
        if (lateUsage !== null) {
          onUsage(lateUsage);
        }

        return Promise.resolve({ usage: final, refusal: null });
      },
    },
  };
};

export const readUsage = async ({
  db,
  runId,
}: {
  db: Knex;
  runId: number;
}): Promise<Run['usage']> => (await runManager.findOne({ db, runId }))!.usage;

export const succeedingAgent = ({
  during = () => undefined,
}: { during?: () => void } = {}): CodingAgent =>
  headlessAgent({
    workTicket: () => {
      during();

      return Promise.resolve({ status: 'succeeded', message: 'Agent finished' });
    },
  });

// What `prepareRun` hands the agent phase, for a test that calls the phase directly.
export const prepared = ({ runId }: { runId: number }): Prepared => {
  const { baseClonePath, sessionCheckoutPath, checkCheckoutPath, publishPath, controlPath } =
    fakeWorkspaceDirs({ runId, claimNumber: 1 });

  return {
    baseClonePath,
    sessionCheckoutPath,
    checkCheckoutPath,
    publishPath,
    controlPath,
    baseCommit: BASE_COMMIT,
    defaultBranch: DEFAULT_BRANCH,
    branch: 'factory/issue-12',
    protectedPaths: [],
    startingPatch: null,
    reviewedTree: null,
    merge: null,
    conversation: EMPTY_CONVERSATION,
  };
};

export const phaseInput = async ({
  db,
  claim,
  fake,
  agent,
}: {
  db: Knex;
  claim: ClaimedRun;
  fake: FakeRunPorts;
  agent: CodingAgent;
}): Promise<{
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
  brief: SessionBrief;
  sessionNumber: number;
}> => {
  const repo = await repoManager.findOne({ db, repoId: claim.ticket.repoId });
  const signal = new AbortController().signal;

  return {
    ctx: {
      db,
      claim,
      repo: repo!,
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
    },
    agent,
    prepared: prepared({ runId: claim.run.id }),
    brief: FIRST_SESSION_BRIEF,
    sessionNumber: claim.run.sessionsStarted,
  };
};
