import type { EventType } from '@agent-factory/contracts';

import { withTransaction } from '../../../adapters/postgres-adapter.ts';
import type { Run } from '../../../entities/run.ts';
import type { RunContext } from './context.ts';
import type { PublishedPullRequest } from './publish-pull-request.ts';
import { CLAIMED_STAGE, WORKER_SOURCE, eventOf, leaseOf } from './records.ts';
import * as runManager from '../../run-manager.ts';
import * as timelineManager from '../../timeline-manager.ts';

const PULL_REQUEST_READY_MESSAGE = 'The pull request is ready for review';

const PULL_REQUEST_EVENTS: Record<
  PublishedPullRequest['change'],
  { type: EventType; verb: string }
> = {
  opened: { type: 'pull_request_opened', verb: 'opened' },
  updated: { type: 'pull_request_updated', verb: 'updated' },
  reopened: { type: 'pull_request_reopened', verb: 'reopened' },
};

// Stored the moment the pull request exists, so a later failure still leaves the link and lets
// the merge webhook find the run. Null means the lease is lost.
export const recordPullRequestNumber = ({
  ctx,
  pullRequest,
}: {
  ctx: RunContext;
  pullRequest: { number: number; url: string };
}): Promise<Run | null> =>
  runManager.recordPullRequest({
    ...leaseOf({ ctx, db: ctx.db }),
    number: pullRequest.number,
    url: pullRequest.url,
  });

export const succeedRun = ({
  ctx,
  pullRequest,
}: {
  ctx: RunContext;
  pullRequest: PublishedPullRequest;
}): Promise<Run | null> =>
  withTransaction({
    db: ctx.db,
    callback: async (trx) => {
      const lease = leaseOf({ ctx, db: trx });
      const { number, url, change } = pullRequest;
      const { type, verb } = PULL_REQUEST_EVENTS[change];

      if (!(await runManager.recordPullRequest({ ...lease, number, url }))) {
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
          type,
          message: `Pull request #${number} ${verb}`,
          simulated: false,
          payload: { number, url, source: WORKER_SOURCE },
        }),
        stage: 'review',
        onlyFromStage: CLAIMED_STAGE,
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
