import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import { DASHBOARD_ACTOR } from '../entities/ticket-retry.ts';
import { DASHBOARD_STOP_MESSAGE } from '../entities/ticket-stop.ts';
import type { StopResult } from '../entities/ticket-stop.ts';
import { RUN_FAILURES } from '../entities/run-failures.ts';
import { sessionEndedMessage } from '../entities/session-policy.ts';
import type { Run } from '../entities/run.ts';
import * as budgetManager from './budget-manager.ts';
import * as runManager from './run-manager.ts';
import * as timelineManager from './timeline-manager.ts';

export type { StopResult };

// The one place the rule lives: only a headless run can be stopped, while it is queued or running.
export const isRunStoppable = ({ run }: { run: Pick<Run, 'agent' | 'status'> | null }): boolean =>
  run !== null &&
  run.agent === HEADLESS_AGENT_NAME &&
  (run.status === 'queued' || run.status === 'running');

const recordEvent = ({
  db,
  run,
  type,
  message,
  stage,
}: {
  db: Knex;
  run: Run;
  type: 'agent_session_ended' | 'run_finished';
  message: string;
  stage?: 'failed';
}) =>
  timelineManager.recordEvent({
    db,
    event: {
      ticketId: run.ticketId,
      runId: run.id,
      actor: DASHBOARD_ACTOR,
      type,
      message,
      simulated: false,
      payload: null,
    },
    stage,
  });

const stopInTransaction = async ({
  db,
  ticketId,
}: {
  db: Knex.Transaction;
  ticketId: number;
}): Promise<StopResult> => {
  const [latest] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  if (!latest) {
    return { stopped: false, refusal: 'no_run' };
  }

  // The run row first, then the ticket and repo rows, in the order the lease sweep takes them.
  const run = await runManager.findOneForUpdate({ db, runId: latest.id });

  if (!isRunStoppable({ run }) || !run) {
    return { stopped: false, refusal: 'not_stoppable' };
  }

  const wasRunning = run.status === 'running';

  if (wasRunning) {
    // Before the status changes: the charge only matches a running run.
    await budgetManager.settleExpiredSession({ db, run });
  }

  const failed = await runManager.failActive({ db, runId: run.id });

  if (!failed) {
    return { stopped: false, refusal: 'not_stoppable' };
  }

  if (wasRunning) {
    await recordEvent({
      db,
      run,
      type: 'agent_session_ended',
      message: sessionEndedMessage({
        sessionNumber: run.sessionsStarted,
        failure: RUN_FAILURES.stoppedByOperator,
      }),
    });
  }

  await recordEvent({
    db,
    run,
    type: 'run_finished',
    message: DASHBOARD_STOP_MESSAGE,
    stage: 'failed',
  });

  return { stopped: true, runId: run.id };
};

// The worker finds out at its next heartbeat: its fenced writes match no row, so it aborts.
export const stopTicketRun = ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<StopResult> =>
  withTransaction({ db, callback: (trx) => stopInTransaction({ db: trx, ticketId }) });
