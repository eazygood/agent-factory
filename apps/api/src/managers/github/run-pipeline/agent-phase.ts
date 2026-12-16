import { FIRST_SESSION_BRIEF } from '../../../entities/coding-agent.ts';
import type { AgentOutcome, CodingAgent } from '../../../entities/coding-agent.ts';
import { addModelUsage, EMPTY_USAGE } from '../../../entities/model-usage.ts';
import type { ModelUsage } from '../../../entities/model-usage.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { ModelAccessPort } from '../../../entities/run-ports.ts';
import type { Run } from '../../../entities/run.ts';
import { reportError, type Prepared, type RunContext } from './context.ts';
import { recordStep } from './records.ts';
import { createUsageSaver } from './usage-saver.ts';
import * as runManager from '../../run-manager.ts';

type Access = ReturnType<ModelAccessPort['open']>;

const AGENT_ERROR_OUTCOME: AgentOutcome = { status: 'failed', message: RUN_FAILURES.agentError };

const leaseOf = ({ ctx }: { ctx: RunContext }) => ({
  db: ctx.db,
  runId: ctx.claim.run.id,
  workerId: ctx.workerId,
});

// A null back means the lease is lost; the next fenced write of the run finds that out, so a live
// save has nothing more to do about it. It never throws: the saver must keep saving.
const saveLiveUsage = async ({
  ctx,
  usage,
}: {
  ctx: RunContext;
  usage: ModelUsage;
}): Promise<void> => {
  try {
    await runManager.recordUsage({ ...leaseOf({ ctx }), usage });
  } catch (error: unknown) {
    reportError({ ctx, what: 'usage save', error });
  }
};

// The proxy throws for a run that already has a session, and that session is not this run's to
// close, so a failed open leaves nothing to clean up.
const openAccess = ({
  ctx,
  onUsage,
}: {
  ctx: RunContext;
  onUsage: (usage: ModelUsage) => void;
}): Access | null => {
  try {
    return ctx.ports.modelAccess.open({ runId: ctx.claim.run.id, onUsage });
  } catch (error: unknown) {
    reportError({ ctx, what: 'model access', error });

    return null;
  }
};

// The proxy throws for a run with no session. Nothing may leave here: the run's outcome does not
// depend on whether the session could be closed.
const closeAccess = async ({ ctx }: { ctx: RunContext }): Promise<ModelUsage | null> => {
  try {
    return await ctx.ports.modelAccess.close({ runId: ctx.claim.run.id });
  } catch (error: unknown) {
    reportError({ ctx, what: 'model access close', error });

    return null;
  }
};

// The start is the first write after the session opens, so a lease that is already lost never
// pays for an agent. A session that will not be used is closed. The run comes back with the
// totals of the sessions before this one.
const markStarted = async ({
  ctx,
  access,
}: {
  ctx: RunContext;
  access: Access;
}): Promise<Run | null> => {
  let startedRun: Run | null = null;

  try {
    startedRun = await runManager.recordAgentStart({
      ...leaseOf({ ctx }),
      billing: access.billing,
    });
  } finally {
    if (startedRun === null) {
      await closeAccess({ ctx });
    }
  }

  return startedRun;
};

const callAgent = async ({
  ctx,
  agent,
  prepared,
  access,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
  access: Access;
}): Promise<AgentOutcome> => {
  try {
    return await agent.workTicket({
      ticket: ctx.claim.ticket,
      brief: FIRST_SESSION_BRIEF,
      workspacePath: prepared.sessionCheckoutPath,
      signal: ctx.signal,
      runId: ctx.claim.run.id,
      env: access.env,
      controlPath: prepared.controlPath,
      writeLog: ctx.runLog.write,
      reportStep: async (step) => {
        await recordStep({ ctx, ...step, simulated: agent.simulated });
      },
    });
  } catch (error: unknown) {
    reportError({ ctx, what: 'agent', error });

    return AGENT_ERROR_OUTCOME;
  }
};

// The live saves are drained before the final one, so a late live save can never overwrite it.
// A final that cannot be had or saved leaves the live totals, which the run reports as a lower
// bound; it never changes the run's outcome.
const saveFinalUsage = async ({
  ctx,
  drain,
  sessionBase,
}: {
  ctx: RunContext;
  drain: () => Promise<void>;
  sessionBase: ModelUsage;
}): Promise<void> => {
  const final = await closeAccess({ ctx });

  await drain();

  if (final === null) {
    return;
  }

  try {
    await runManager.recordFinalUsage({
      ...leaseOf({ ctx }),
      usage: addModelUsage({ base: sessionBase, session: final }),
    });
  } catch (error: unknown) {
    reportError({ ctx, what: 'final usage save', error });
  }
};

// Null means the lease was lost before the agent started, and nothing was written.
export const runAgentPhase = async ({
  ctx,
  agent,
  prepared,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
}): Promise<AgentOutcome | null> => {
  // What the run's earlier sessions summed to; known once this session's start has been written,
  // which is before the agent can make a call.
  let sessionBase: ModelUsage = EMPTY_USAGE;
  const saver = createUsageSaver({
    save: (usage) =>
      saveLiveUsage({ ctx, usage: addModelUsage({ base: sessionBase, session: usage }) }),
  });
  const access = openAccess({ ctx, onUsage: saver.offer });

  if (access === null) {
    return AGENT_ERROR_OUTCOME;
  }

  for (const secret of access.secrets) {
    ctx.runLog.addSecret(secret);
  }

  const startedRun = await markStarted({ ctx, access });

  if (startedRun === null) {
    return null;
  }

  sessionBase = startedRun.usage ?? EMPTY_USAGE;

  try {
    return await callAgent({ ctx, agent, prepared, access });
  } finally {
    await saveFinalUsage({ ctx, drain: saver.drain, sessionBase });
  }
};
