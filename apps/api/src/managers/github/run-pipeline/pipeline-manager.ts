import type { Knex } from 'knex';

import type { CodingAgent } from '../../../entities/coding-agent.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { RunLog } from '../../../entities/run-log.ts';
import type { RunPorts } from '../../../entities/run-ports.ts';
import type { PreparedWorkspace } from '../../../entities/workspace-port.ts';
import type { Run } from '../../../entities/run.ts';
import type { Logger } from '../../../types.ts';
import {
  WORKER_ERROR_OUTCOME,
  claimOutcomeOrWorkerError,
  startClaimTrace,
} from './claim-tracing.ts';
import { settle, type Prepared, type RunContext, type WaitBeforeNextAttempt } from './context.ts';
import { prepareRun } from './prepare.ts';
import { NO_GATE, withGate } from './gate-guard.ts';
import { publishRun } from './publish.ts';
import { abortableSleep } from './publish-retry.ts';
import { endRun } from './records.ts';
import { runSessionLoop } from './session-loop.ts';
import type { ClaimedRun } from '../../worker-manager.ts';
import * as repoManager from '../../repo-manager.ts';

// A failure before the workspace names the log's path has no log to write to, so this one discards
// every line. Its redact is the identity: nothing that runs before the workspace produces output
// that needs scrubbing.
const DISCARDING_LOG: RunLog = {
  addSecret: () => undefined,
  write: () => undefined,
  redact: (text) => text,
  close: () => Promise.resolve(),
};

// Every session works from the issue as GitHub has it once the claim was prepared, and so does
// the pull request.
const workPreparedClaim = async ({
  ctx,
  agent,
  prepared,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
}): Promise<Run | null> => {
  const tested = await runSessionLoop({ ctx, agent, prepared });

  if (!tested.ok) {
    return tested.run;
  }

  const startedAt = new Date();
  const run = await publishRun({ ctx, prepared, change: tested.value });

  ctx.trace.recordPublish({ startedAt, endedAt: new Date(), status: run?.status ?? 'lease_lost' });

  return run;
};

const runPipeline = async ({
  ctx,
  agent,
  workspace,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  workspace: PreparedWorkspace;
}): Promise<Run | null> => {
  const preparation = await prepareRun({ ctx, workspace });

  if (!preparation.ok) {
    return preparation.run;
  }

  const { prepared, ticket } = preparation.value;

  return workPreparedClaim({ ctx: { ...ctx, claim: { ...ctx.claim, ticket } }, agent, prepared });
};

// Everything after the repo has loaded, so the claim's trace covers every way the claim ends.
const workClaim = async ({
  ctx,
  agent,
  secrets,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  secrets: readonly string[];
}): Promise<Run | null> => {
  const { ports, claim } = ctx;

  if (ctx.repo.checks.length === 0) {
    return (await endRun({ ctx, message: RUN_FAILURES.noChecks })).run;
  }

  const workspace = await settle({
    ctx,
    what: 'workspace',
    action: () =>
      ports.workspace.prepare({ runId: claim.run.id, claimNumber: claim.run.claimCount }),
  });

  if (!workspace.ok) {
    return (await endRun({ ctx, message: RUN_FAILURES.cloneFailed })).run;
  }

  const runLog = ports.log.open({ path: workspace.value.logPath });

  try {
    for (const secret of secrets) {
      runLog.addSecret(secret);
    }

    return await withGate({
      ctx: { ...ctx, runLog },
      work: (gated) => runPipeline({ ctx: gated, agent, workspace: workspace.value }),
    });
  } finally {
    await runLog.close();
  }
};

// Drives one claimed run to a finished one, or returns null when the lease was lost and nothing
// more was written. `secrets` are values the log must scrub from the first line, such as the
// Anthropic key; installation tokens are added as they are minted. The caller owns the
// heartbeat that keeps the lease alive.
export const workClaimedHeadlessRun = async ({
  db,
  claim,
  agent,
  ports,
  workerId,
  owner,
  signal,
  logger,
  secrets,
  waitBeforeNextAttempt = abortableSleep,
}: {
  db: Knex;
  claim: ClaimedRun;
  agent: CodingAgent;
  ports: RunPorts;
  workerId: string;
  owner: string;
  signal: AbortSignal;
  logger: Logger;
  secrets: readonly string[];
  waitBeforeNextAttempt?: WaitBeforeNextAttempt;
}): Promise<Run | null> => {
  const repo = await repoManager.findOne({ db, repoId: claim.ticket.repoId });

  if (!repo) {
    throw new Error(`Repo ${claim.ticket.repoId} for run ${claim.run.id} is missing`);
  }

  const trace = startClaimTrace({ ports, claim, repo, workerId, logger });
  // Stays a worker error unless the claim returns, so a throw still ends the claim's span.
  let outcome = WORKER_ERROR_OUTCOME;

  try {
    const run = await workClaim({
      ctx: {
        db,
        claim,
        repo,
        ports,
        workerId,
        owner,
        signal,
        limits: { signal },
        logger,
        runLog: DISCARDING_LOG,
        trace,
        gate: NO_GATE,
        waitBeforeNextAttempt,
      },
      agent,
      secrets,
    });

    outcome = claimOutcomeOrWorkerError({ run, runId: claim.run.id, logger });

    return run;
  } finally {
    trace.end(outcome);
  }
};
