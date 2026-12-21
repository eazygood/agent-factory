import type { EventType, TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { Run } from '../entities/run.ts';
import { MAX_AGENT_SESSIONS, RUN_REQUEUED_MESSAGE } from '../entities/run-constants.ts';
import { RUN_FAILURES } from '../entities/run-failures.ts';
import { sessionEndedMessage } from '../entities/session-policy.ts';
import * as budgetManager from './budget-manager.ts';
import * as runManager from './run-manager.ts';
import * as timelineManager from './timeline-manager.ts';

const recordSweepEvent = ({
  db,
  run,
  actor,
  type,
  message,
  stage,
}: {
  db: Knex;
  run: Run;
  actor: string;
  type: EventType;
  message: string;
  stage?: TicketStage;
}) =>
  timelineManager.recordEvent({
    db,
    event: {
      ticketId: run.ticketId,
      runId: run.id,
      actor,
      type,
      message,
      simulated: false,
      payload: null,
    },
    stage,
  });

// The dead worker's session ends first; what the run does next is the event after it.
const recordSessionEnded = ({ db, run, actor }: { db: Knex; run: Run; actor: string }) =>
  recordSweepEvent({
    db,
    run,
    actor,
    type: 'agent_session_ended',
    message: sessionEndedMessage({
      sessionNumber: run.sessionsStarted,
      failure: RUN_FAILURES.workerStopped,
    }),
  });

// False when the run was no longer running, so there was nothing to requeue and nothing to record.
const requeueRun = async ({
  db,
  run,
  actor,
}: {
  db: Knex.Transaction;
  run: Run;
  actor: string;
}): Promise<boolean> => {
  const requeued = await runManager.requeueExpired({ db, runId: run.id });

  if (requeued === null) {
    return false;
  }

  await recordSessionEnded({ db, run, actor });
  await recordSweepEvent({
    db,
    run,
    actor,
    type: 'run_requeued',
    message: RUN_REQUEUED_MESSAGE,
    stage: 'queued',
  });

  return true;
};

// False when the run was no longer running, as for requeueRun.
const giveUpOnRun = async ({
  db,
  run,
  actor,
}: {
  db: Knex.Transaction;
  run: Run;
  actor: string;
}): Promise<boolean> => {
  const failed = await runManager.failExpired({ db, runId: run.id });

  if (failed === null) {
    return false;
  }

  await recordSessionEnded({ db, run, actor });
  await recordSweepEvent({
    db,
    run,
    actor,
    type: 'run_finished',
    message: RUN_FAILURES.gaveUp,
    stage: 'failed',
  });

  return true;
};

// What a sweep does to one run whose worker stopped renewing its lease: requeue it while it has
// sessions left, fail it once they are used up. The caller's transaction holds the run's row lock.
// True when the run was requeued or failed, false when it was no longer running.
export const endExpiredRun = async ({
  db,
  run,
  actor,
}: {
  db: Knex.Transaction;
  run: Run;
  actor: string;
}): Promise<boolean> => {
  // Before the status changes: the charge only matches a running run.
  await budgetManager.settleExpiredSession({ db, run });

  if (run.sessionsStarted < MAX_AGENT_SESSIONS) {
    return requeueRun({ db, run, actor });
  }

  return giveUpOnRun({ db, run, actor });
};
