import { RUN_FAILURES, type RunFailureText } from '../../../entities/run-failures.ts';
import * as runManager from '../../run-manager.ts';
import { settle } from './context.ts';
import { findReviewTips } from './prepare-review.ts';
import {
  publishDone,
  publishEnded,
  publishRetryable,
  type PublishAttemptResult,
} from './publish-attempt.ts';
import type { PublishTarget } from './publish-clone.ts';
import { endRun } from './records.ts';

// A conflict run builds only on the tip it merged, or on what this run pushed. A review run builds
// only on the commit its review looked at, or on what was pushed for that review. Any other run
// builds on anything the factory pushed for the ticket.
const trustedTips = async ({ ctx, prepared }: PublishTarget): Promise<string[]> => {
  if (prepared.checkFixTip) {
    const run = await runManager.findOne({ db: ctx.db, runId: ctx.claim.run.id });

    return [prepared.checkFixTip, ...(run?.pushedCommits ?? [])];
  }

  if (prepared.merge) {
    const run = await runManager.findOne({ db: ctx.db, runId: ctx.claim.run.id });

    return [prepared.merge.tip, ...(run?.pushedCommits ?? [])];
  }

  const { review } = ctx.claim.run;

  return review
    ? findReviewTips({ ctx, review })
    : runManager.findPushedCommitsForTicket({ db: ctx.db, ticketId: ctx.claim.ticket.id });
};

// Why a tip that is not trusted, or a branch that is gone, ends the run. Null for a run that may
// build on a missing branch: a review or conflict run's branch was there when it started.
const movedMessage = ({ ctx, prepared }: PublishTarget): RunFailureText | null => {
  if (prepared.merge) {
    return RUN_FAILURES.conflictBranchMoved;
  }

  if (prepared.checkFixTip) {
    return RUN_FAILURES.reviewBranchMoved;
  }

  return ctx.claim.run.review ? RUN_FAILURES.reviewBranchMoved : null;
};

// Every commit the factory pushes is recorded first, so a tip that no run of this ticket recorded
// came from someone else, and the factory never builds on it or pushes over it. The recorded
// commits are read after the fetch because a commit is recorded before it is pushed: whatever
// the fetch returned is already recorded, while a list read earlier could miss it.
export const findTrustedBranchTip = async ({
  ctx,
  prepared,
  token,
}: PublishTarget & { token: string }): Promise<PublishAttemptResult<string | null>> => {
  const fetched = await settle({
    ctx,
    what: 'branch fetch',
    action: () =>
      ctx.ports.git.fetchRemoteBranch({
        dir: prepared.publishPath,
        branch: prepared.branch,
        token,
        ...ctx.limits,
      }),
  });

  if (!fetched.ok) {
    return publishRetryable;
  }

  const tip = fetched.value;
  const moved = movedMessage({ ctx, prepared });

  if (tip === null && moved === null) {
    return publishDone(null);
  }

  const trusted = await trustedTips({ ctx, prepared });

  if (tip === null || !trusted.includes(tip)) {
    ctx.runLog.write(`Refused: ${prepared.branch} is at ${tip ?? 'no commit'}, not a trusted tip`);

    return publishEnded(await endRun({ ctx, message: moved ?? RUN_FAILURES.foreignCommits }));
  }

  return publishDone(tip);
};
