import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import type { AgentOutcome, AgentStep, CodingAgent } from '../entities/coding-agent.ts';
import type { Run } from '../entities/run.ts';
import type { Ticket } from '../entities/ticket.ts';
import type { Logger } from '../types.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';
import * as timelineManager from './timeline-manager.ts';

export type ClaimedRun = { run: Run; ticket: Ticket };

// The ticket is loaded after run_claimed is recorded so the returned stage already reads
// in_progress. Null means nothing was queued, which is not an error.
export const claimNextRun = ({
  db,
  workerId,
  agent,
}: {
  db: Knex;
  workerId: string;
  agent: CodingAgent;
}): Promise<ClaimedRun | null> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const run = await runManager.claimNextQueued({ db: trx, workerId, agent: agent.name });

      if (!run) {
        return null;
      }

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: run.ticketId,
          runId: run.id,
          actor: workerId,
          type: 'run_claimed',
          message: `Claimed by ${workerId}`,
          simulated: false,
          payload: { agent: agent.name },
        },
        stage: 'in_progress',
      });

      const ticket = await ticketManager.findOne({ db: trx, ticketId: run.ticketId });

      if (!ticket) {
        throw new Error(`Ticket ${run.ticketId} for run ${run.id} is missing`);
      }

      return { run, ticket };
    },
  });

// The simulated agent has no checkout, cannot be stopped and writes no log, so it gets inert
// stand-ins.
const NO_WORKSPACE = null;
const NO_ENV: Record<string, string> = {};
const NO_CONTROL_PATH = null;
const NEVER_ABORTED = new AbortController().signal;
const DISCARD_LOG = (): void => undefined;

const AGENT_ERROR_OUTCOME: AgentOutcome = {
  status: 'failed',
  message: 'Run failed: the agent stopped with an error',
};

const recordStep = ({
  db,
  claim,
  step,
  workerId,
  agent,
}: {
  db: Knex;
  claim: ClaimedRun;
  step: AgentStep;
  workerId: string;
  agent: CodingAgent;
}) =>
  withTransaction({
    db,
    callback: (trx) =>
      timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: claim.ticket.id,
          runId: claim.run.id,
          actor: workerId,
          type: step.type,
          message: step.message,
          simulated: agent.simulated,
          payload: step.payload,
        },
      }),
  });

// The error text goes to the log only, never the timeline: it may carry secrets.
const runAgent = async ({
  db,
  claim,
  agent,
  workerId,
  logger,
}: {
  db: Knex;
  claim: ClaimedRun;
  agent: CodingAgent;
  workerId: string;
  logger: Logger;
}): Promise<AgentOutcome> => {
  try {
    return await agent.workTicket({
      ticket: claim.ticket,
      workspacePath: NO_WORKSPACE,
      signal: NEVER_ABORTED,
      runId: claim.run.id,
      env: NO_ENV,
      controlPath: NO_CONTROL_PATH,
      writeLog: DISCARD_LOG,
      // A step that cannot be recorded fails the run as an agent error: the agent must not
      // run on without its timeline.
      reportStep: async (step) => {
        await recordStep({ db, claim, step, workerId, agent });
      },
    });
  } catch (error: unknown) {
    logger.error({ err: error, runId: claim.run.id, workerId }, 'agent failed');

    return AGENT_ERROR_OUTCOME;
  }
};

export const workClaimedRun = async ({
  db,
  claim,
  agent,
  workerId,
  logger,
}: {
  db: Knex;
  claim: ClaimedRun;
  agent: CodingAgent;
  workerId: string;
  logger: Logger;
}): Promise<Run> => {
  const outcome = await runAgent({ db, claim, agent, workerId, logger });

  return withTransaction({
    db,
    callback: async (trx) => {
      const run = await runManager.updateOne({
        db: trx,
        runId: claim.run.id,
        status: outcome.status,
      });

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: claim.ticket.id,
          runId: claim.run.id,
          actor: workerId,
          type: 'run_finished',
          message: outcome.message,
          simulated: agent.simulated,
          payload: null,
        },
        stage: outcome.status === 'succeeded' ? 'done' : 'failed',
      });

      return run;
    },
  });
};

export const workNextRun = async ({
  db,
  agent,
  workerId,
  logger,
}: {
  db: Knex;
  agent: CodingAgent;
  workerId: string;
  logger: Logger;
}): Promise<boolean> => {
  const claim = await claimNextRun({ db, workerId, agent });

  if (!claim) {
    return false;
  }

  await workClaimedRun({ db, claim, agent, workerId, logger });

  return true;
};
