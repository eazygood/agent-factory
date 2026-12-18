import { addModelUsage } from '../../../entities/model-usage.ts';
import type { ModelUsage } from '../../../entities/model-usage.ts';
import type { SessionClosed } from '../../../entities/run-ports.ts';
import type { Run } from '../../../entities/run.ts';
import { reportError, type RunContext } from './context.ts';
import type { ModelAccess } from './agent-call.ts';
import * as runManager from '../../run-manager.ts';

const leaseOf = ({ ctx }: { ctx: RunContext }) => ({
  db: ctx.db,
  runId: ctx.claim.run.id,
  workerId: ctx.workerId,
});

// A null back means the lease is lost; the next fenced write of the run finds that out, so a live
// save has nothing more to do about it. It never throws: the saver must keep saving.
export const saveLiveUsage = async ({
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
export const openAccess = ({
  ctx,
  allowanceUsd,
  onUsage,
}: {
  ctx: RunContext;
  allowanceUsd: number;
  onUsage: (usage: ModelUsage) => void;
}): ModelAccess | null => {
  try {
    return ctx.ports.modelAccess.open({
      runId: ctx.claim.run.id,
      allowanceUsd,
      onUsage,
      onCall: ctx.trace.recordModelCall,
    });
  } catch (error: unknown) {
    reportError({ ctx, what: 'model access', error });

    return null;
  }
};

// The proxy throws for a run with no session. Nothing may leave here: the run's outcome does not
// depend on whether the session could be closed.
const closeAccess = async ({ ctx }: { ctx: RunContext }): Promise<SessionClosed | null> => {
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
export const markStarted = async ({
  ctx,
  access,
}: {
  ctx: RunContext;
  access: ModelAccess;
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

// The live saves are drained before the final one, so a late live save can never overwrite it.
// A final that cannot be had or saved leaves the live totals, which the run reports as a lower
// bound; it never changes the run's outcome. What the proxy closed with goes to the budget.
export const saveFinalUsage = async ({
  ctx,
  drain,
  sessionBase,
}: {
  ctx: RunContext;
  drain: () => Promise<void>;
  sessionBase: ModelUsage;
}): Promise<SessionClosed | null> => {
  const closed = await closeAccess({ ctx });

  ctx.trace.recordSessionUsage({ usage: closed?.usage ?? null });
  await drain();

  if (closed === null) {
    return null;
  }

  try {
    await runManager.recordFinalUsage({
      ...leaseOf({ ctx }),
      usage: addModelUsage({ base: sessionBase, session: closed.usage }),
    });
  } catch (error: unknown) {
    reportError({ ctx, what: 'final usage save', error });
  }

  return closed;
};
