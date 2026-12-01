import { AGENT_REPORTED_SOURCE, type TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { SIMULATED_AGENT_NAME } from '../entities/coding-agent.ts';
import type { AgentStepReport } from '../entities/external-run.ts';
import type { Run } from '../entities/run.ts';
import { RunNotFoundError } from '../errors/errors.ts';
import { RunConflictError } from '../errors/run-conflict-error.ts';
import * as runManager from './run-manager.ts';
import * as timelineManager from './timeline-manager.ts';

type FinishStatus = 'succeeded' | 'failed';

// The message is composed here, never taken from the agent: free text from an agent could carry
// secrets onto the timeline.
const FINISH_MESSAGE_BY_STATUS: Record<FinishStatus, string> = {
  succeeded: 'Run finished: agent reported success',
  failed: 'Run finished: agent reported failure',
};

const FINISH_STAGE_BY_STATUS: Record<FinishStatus, TicketStage> = {
  succeeded: 'done',
  failed: 'failed',
};

// A missing ticket, an unreserved run, another agent's run and a run already claimed all look
// the same to the claim statement, so they share one conflict.
export const claimRun = ({
  db,
  ticketId,
  agent,
  sessionId,
}: {
  db: Knex;
  ticketId: number;
  agent: string;
  sessionId: string;
}): Promise<Run> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const run = await runManager.claimQueuedForAgent({ db: trx, ticketId, agent, sessionId });

      if (!run) {
        throw new RunConflictError({
          message: `Ticket ${ticketId} has no queued run reserved for ${agent}`,
        });
      }

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId,
          runId: run.id,
          actor: sessionId,
          type: 'run_claimed',
          message: `Claimed by ${sessionId}`,
          simulated: false,
          payload: { agent },
        },
        stage: 'in_progress',
      });

      return run;
    },
  });

// Steps and finish both lock the run row first, so a step that races a finish either lands
// before run_finished or finds the run already finished and conflicts.
const lockRunningRun = async ({
  db,
  runId,
}: {
  db: Knex;
  runId: number;
}): Promise<Run & { workerId: string }> => {
  const run = await runManager.findOneForUpdate({ db, runId });

  if (!run) {
    throw new RunNotFoundError({ runId });
  }

  if (run.status !== 'running') {
    throw new RunConflictError({ message: `Run ${runId} is ${run.status}, not running` });
  }

  // The worker owns its runs; a second, real-looking run_finished from outside would break the
  // one-finish rule and read as agent-reported on a simulated run.
  if (run.agent === null || run.agent === SIMULATED_AGENT_NAME) {
    throw new RunConflictError({ message: `Run ${runId} does not belong to an external agent` });
  }

  if (!run.workerId) {
    throw new Error(`Run ${runId} is running without a worker`);
  }

  return { ...run, workerId: run.workerId };
};

const buildStepPayload = ({ step }: { step: AgentStepReport }): Record<string, unknown> => {
  if (step.type === 'check_ran') {
    return { source: AGENT_REPORTED_SOURCE, command: step.command, exitCode: step.exitCode };
  }

  return { source: AGENT_REPORTED_SOURCE };
};

export const reportStep = ({
  db,
  runId,
  step,
}: {
  db: Knex;
  runId: number;
  step: AgentStepReport;
}): Promise<number> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const run = await lockRunningRun({ db: trx, runId });
      const event = await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: run.ticketId,
          runId,
          actor: run.workerId,
          type: step.type,
          message: step.message,
          simulated: false,
          payload: buildStepPayload({ step }),
        },
      });

      return event.id;
    },
  });

export const finishRun = ({
  db,
  runId,
  status,
}: {
  db: Knex;
  runId: number;
  status: FinishStatus;
}): Promise<Run> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const run = await lockRunningRun({ db: trx, runId });
      const finished = await runManager.updateOne({ db: trx, runId, status });

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: run.ticketId,
          runId,
          actor: run.workerId,
          type: 'run_finished',
          message: FINISH_MESSAGE_BY_STATUS[status],
          simulated: false,
          payload: { source: AGENT_REPORTED_SOURCE },
        },
        stage: FINISH_STAGE_BY_STATUS[status],
      });

      return finished;
    },
  });
