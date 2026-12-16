import type { EventType } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { withTransaction } from '../../../adapters/postgres-adapter.ts';
import type { Run } from '../../../entities/run.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { RunContext } from './context.ts';
import * as runManager from '../../run-manager.ts';
import * as timelineManager from '../../timeline-manager.ts';

export const WORKER_SOURCE = 'worker';
const PULL_REQUEST_READY_MESSAGE = 'The pull request is ready for review';

const eventOf = ({
  ctx,
  type,
  message,
  simulated,
  payload,
}: {
  ctx: RunContext;
  type: EventType;
  message: string;
  simulated: boolean;
  payload: Record<string, unknown> | null;
}) => ({
  ticketId: ctx.claim.ticket.id,
  runId: ctx.claim.run.id,
  actor: ctx.workerId,
  type,
  message,
  simulated,
  payload,
});

const leaseOf = ({ ctx, db }: { ctx: RunContext; db: Knex }) => ({
  db,
  runId: ctx.claim.run.id,
  workerId: ctx.workerId,
});

// An agent step lands in its own transaction and never beside a run write: the lease sweep locks
// the run row first and the ticket row second, so a step that did both the other way round could
// deadlock with it. After a sweep a step is cosmetic, which is why it needs no fence.
export const recordStep = ({
  ctx,
  type,
  message,
  simulated,
  payload,
}: {
  ctx: RunContext;
  type: EventType;
  message: string;
  simulated: boolean;
  payload: Record<string, unknown> | null;
}) =>
  withTransaction({
    db: ctx.db,
    callback: (trx) =>
      timelineManager.recordEvent({
        db: trx,
        event: eventOf({ ctx, type, message, simulated, payload }),
      }),
  });

// The run row is written first, as the sweep does, and the event after it under the same fence,
// so nothing lands once the sweep has requeued the run. Null means the lease is lost.
export const recordEventWhileOwned = ({
  ctx,
  type,
  message,
  payload,
}: {
  ctx: RunContext;
  type: EventType;
  message: string;
  payload: Record<string, unknown> | null;
}): Promise<Run | null> =>
  withTransaction({
    db: ctx.db,
    callback: async (trx) => {
      const run = await runManager.confirmLease(leaseOf({ ctx, db: trx }));

      if (!run) {
        return null;
      }

      await timelineManager.recordEvent({
        db: trx,
        event: eventOf({ ctx, type, message, simulated: false, payload }),
      });

      return run;
    },
  });

// A stop requested by the operator outranks whatever failure the stop caused, because an aborted
// agent or container reports itself as an ordinary error.
const failureMessage = ({ ctx, message }: { ctx: RunContext; message: string }): string =>
  ctx.signal.aborted ? RUN_FAILURES.stoppedByOperator : message;

// The run row is written first, as the sweep does, and the event after it. Null means the run
// is no longer this worker's: nothing was written.
export const failRun = ({
  ctx,
  message,
}: {
  ctx: RunContext;
  message: string;
}): Promise<Run | null> =>
  withTransaction({
    db: ctx.db,
    callback: async (trx) => {
      const run = await runManager.finishFenced({ ...leaseOf({ ctx, db: trx }), status: 'failed' });

      if (!run) {
        return null;
      }

      await timelineManager.recordEvent({
        db: trx,
        event: eventOf({
          ctx,
          type: 'run_finished',
          message: failureMessage({ ctx, message }),
          simulated: false,
          payload: null,
        }),
        stage: 'failed',
      });

      return run;
    },
  });

// Stored the moment the pull request exists, so a later failure still leaves the link and lets
// the merge webhook find the run. Null means the lease is lost.
export const recordOpenedPullRequest = ({
  ctx,
  pullRequest,
}: {
  ctx: RunContext;
  pullRequest: { number: number; url: string };
}): Promise<Run | null> =>
  runManager.recordPullRequest({ ...leaseOf({ ctx, db: ctx.db }), ...pullRequest });

export const succeedRun = ({
  ctx,
  pullRequest,
}: {
  ctx: RunContext;
  pullRequest: { number: number; url: string };
}): Promise<Run | null> =>
  withTransaction({
    db: ctx.db,
    callback: async (trx) => {
      const lease = leaseOf({ ctx, db: trx });

      if (!(await runManager.recordPullRequest({ ...lease, ...pullRequest }))) {
        return null;
      }

      const run = await runManager.finishFenced({ ...lease, status: 'succeeded' });

      if (!run) {
        return null;
      }

      await timelineManager.recordEvent({
        db: trx,
        event: eventOf({
          ctx,
          type: 'pull_request_opened',
          message: `Pull request #${pullRequest.number} opened`,
          simulated: false,
          payload: { ...pullRequest, source: WORKER_SOURCE },
        }),
        stage: 'review',
      });
      await timelineManager.recordEvent({
        db: trx,
        event: eventOf({
          ctx,
          type: 'run_finished',
          message: PULL_REQUEST_READY_MESSAGE,
          simulated: false,
          payload: null,
        }),
      });

      return run;
    },
  });
