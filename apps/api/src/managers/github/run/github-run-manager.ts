import type { Knex } from 'knex';

import type { AgentOutcome, CodingAgent } from '../../../entities/coding-agent.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { RunLog } from '../../../entities/run-log.ts';
import type { PreparedWorkspace, RunPorts } from '../../../entities/run-ports.ts';
import type { Run } from '../../../entities/run.ts';
import type { Logger } from '../../../types.ts';
import { runChecks } from './github-run-checks.ts';
import { stagePatch } from './github-run-commit.ts';
import { attempt, reportError, type Prepared, type RunContext } from './github-run-context.ts';
import { prepareRun } from './github-run-prepare.ts';
import { publishRun } from './github-run-publish.ts';
import { failRun, recordStep } from './github-run-records.ts';
import type { ClaimedRun } from '../../worker-manager.ts';
import * as repoManager from '../../repo-manager.ts';

// A failure before the workspace names the log's path has no log to write to.
const INERT_LOG: RunLog = {
  addSecret: () => undefined,
  write: () => undefined,
  close: () => Promise.resolve(),
};

// The only agent messages allowed onto the timeline. The agent's own words, if it ever sent
// others, are not trusted to be free of secrets.
const AGENT_FAILURES: readonly string[] = [RUN_FAILURES.agentLimit, RUN_FAILURES.agentError];

const runAgent = async ({
  ctx,
  agent,
  prepared,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
}): Promise<AgentOutcome> => {
  try {
    return await agent.workTicket({
      ticket: ctx.claim.ticket,
      workspacePath: prepared.repoPath,
      signal: ctx.signal,
      writeLog: ctx.runLog.write,
      reportStep: async (step) => {
        await recordStep({ ctx, ...step, simulated: agent.simulated });
      },
    });
  } catch (error: unknown) {
    reportError({ ctx, what: 'agent', error });

    return { status: 'failed', message: RUN_FAILURES.agentError };
  }
};

// The one place an agent's outcome becomes the next step. An operator stop is checked first: an
// aborted agent reports an ordinary error, which would hide that the run was stopped on purpose.
export const handleAgentOutcome = async ({
  ctx,
  prepared,
  outcome,
}: {
  ctx: RunContext;
  prepared: Prepared;
  outcome: AgentOutcome;
}): Promise<Run | null> => {
  if (ctx.signal.aborted) {
    return failRun({ ctx, message: RUN_FAILURES.stoppedByOperator });
  }

  if (outcome.status === 'failed') {
    const known = AGENT_FAILURES.includes(outcome.message);

    return failRun({ ctx, message: known ? outcome.message : RUN_FAILURES.agentError });
  }

  // The patch is taken before the checks, so files a check leaves behind never reach the PR.
  const staged = await stagePatch({ ctx, prepared });

  if (!staged.ok) {
    return staged.run;
  }

  const checks = await runChecks({ ctx, prepared });

  if (!checks.ok) {
    return checks.run;
  }

  return publishRun({ ctx, prepared, patch: staged.value, reports: checks.value });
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
  const prepared = await prepareRun({ ctx, workspace });

  if (!prepared.ok) {
    return prepared.run;
  }

  if (ctx.signal.aborted) {
    return failRun({ ctx, message: RUN_FAILURES.stoppedByOperator });
  }

  const outcome = await runAgent({ ctx, agent, prepared: prepared.value });

  return handleAgentOutcome({ ctx, prepared: prepared.value, outcome });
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
}): Promise<Run | null> => {
  const repo = await repoManager.findOne({ db, repoId: claim.ticket.repoId });

  if (!repo) {
    throw new Error(`Repo ${claim.ticket.repoId} for run ${claim.run.id} is missing`);
  }

  const bare: RunContext = {
    db,
    claim,
    repo,
    ports,
    workerId,
    owner,
    signal,
    limits: { signal },
    logger,
    runLog: INERT_LOG,
  };

  if (repo.checks.length === 0) {
    return failRun({ ctx: bare, message: RUN_FAILURES.noChecks });
  }

  const workspace = await attempt({
    ctx: bare,
    what: 'workspace',
    action: () => ports.workspace.prepare({ runId: claim.run.id }),
  });

  if (!workspace.ok) {
    return failRun({ ctx: bare, message: RUN_FAILURES.cloneFailed });
  }

  const runLog = ports.log.open({ path: workspace.value.logPath });

  try {
    for (const secret of secrets) {
      runLog.addSecret(secret);
    }

    return await runPipeline({ ctx: { ...bare, runLog }, agent, workspace: workspace.value });
  } finally {
    await runLog.close();
  }
};
