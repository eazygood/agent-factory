import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { Run } from '../../../entities/run.ts';
import { settle, type Prepared, type RunContext } from './context.ts';
import { mintToken } from './prepare.ts';
import {
  publishDone,
  publishEnded,
  publishRetryable,
  type PublishAttemptResult,
} from './publish-attempt.ts';
import { commentFindings } from './check-findings.ts';
import { clearToPublish } from './publish-clearance.ts';
import { buildPublishCommit } from './publish-commit.ts';
import {
  carryFirstChange,
  refuseMergedPullRequest,
  upsertPullRequest,
  type FirstPullRequest,
  type PublishedPullRequest,
} from './publish-pull-request.ts';
import { withPublishRetries } from './publish-retry.ts';
import { endRun } from './records.ts';
import { recordPullRequestNumber, succeedRun } from './records-success.ts';
import { repoSlug } from './repo-address.ts';
import type { TestedChange } from './agent-session.ts';

type PublishAttemptInput = {
  ctx: RunContext;
  prepared: Prepared;
  change: TestedChange;
  token: string;
  firstPullRequest: FirstPullRequest;
};

const requestReview = ({
  ctx,
  number,
  token,
}: {
  ctx: RunContext;
  number: number;
  token: string;
}) =>
  settle({
    ctx,
    what: 'review request',
    action: () =>
      ctx.ports.github.requestReview({
        token,
        repo: repoSlug({ ctx }),
        number,
        reviewer: ctx.owner,
        ...ctx.limits,
      }),
  });

// The workspace is only worth keeping while the run needs a post-mortem; a failed removal must
// not undo a pull request that exists.
const removeWorkspace = async ({ ctx }: { ctx: RunContext }): Promise<void> => {
  await settle({
    ctx,
    what: 'workspace removal',
    action: () => ctx.ports.workspace.remove({ runId: ctx.claim.run.id }),
  });
};

// One try at everything that reaches GitHub: the commit, the push, the pull request and the review
// request, a merged pull request refused before the push. A retry starts over from a fresh clone;
// a push that landed on an earlier try is recognised there and not repeated as a second commit.
const publishAttempt = async ({
  ctx,
  prepared,
  change,
  token,
  firstPullRequest,
}: PublishAttemptInput): Promise<PublishAttemptResult<PublishedPullRequest>> => {
  const commit = await buildPublishCommit({ ctx, prepared, change, token });

  if (commit.outcome !== 'done') {
    return commit;
  }

  const mergeCheck = await settle({
    ctx,
    what: 'pull request lookup',
    action: () => refuseMergedPullRequest({ ctx, prepared, token }),
  });

  if (!mergeCheck.ok) {
    return publishRetryable;
  }

  if (!mergeCheck.value.ok) {
    return publishEnded({ run: mergeCheck.value.run });
  }

  const beforePush = await clearToPublish({ ctx });

  if (!beforePush.ok) {
    return publishEnded({ run: beforePush.run });
  }

  const pushed = await settle({
    ctx,
    what: 'push',
    action: () =>
      ctx.ports.git.pushCommit({
        dir: prepared.publishPath,
        commit: commit.value,
        branch: prepared.branch,
        token,
        ...ctx.limits,
      }),
  });

  if (!pushed.ok) {
    return publishRetryable;
  }

  ctx.runLog.write(`Pushed branch ${prepared.branch}`);

  const upsertCall = await settle({
    ctx,
    what: 'pull request',
    action: () => upsertPullRequest({ ctx, prepared, reports: change.reports, token }),
  });

  if (!upsertCall.ok) {
    return publishRetryable;
  }

  const upsertStep = upsertCall.value;

  if (!upsertStep.ok) {
    return publishEnded({ run: upsertStep.run });
  }

  if (!(await recordPullRequestNumber({ ctx, pullRequest: upsertStep.value }))) {
    return publishEnded({ run: null });
  }

  const beforeReview = await clearToPublish({ ctx });

  if (!beforeReview.ok) {
    return publishEnded({ run: beforeReview.run });
  }

  const pullRequest = carryFirstChange({ first: firstPullRequest, pullRequest: upsertStep.value });
  const reviewed = await requestReview({ ctx, number: pullRequest.number, token });

  return reviewed.ok ? publishDone(pullRequest) : publishRetryable;
};

// Null means the lease was lost at one of the ownership checks, or in a fenced write. The branch
// name goes to the run log, never the timeline. The change is what the checks passed on.
export const publishRun = async ({
  ctx,
  prepared,
  change,
}: {
  ctx: RunContext;
  prepared: Prepared;
  change: TestedChange;
}): Promise<Run | null> => {
  const minted = await settle({ ctx, what: 'token', action: () => mintToken({ ctx }) });

  if (!minted.ok) {
    return (await endRun({ ctx, message: RUN_FAILURES.publishFailed })).run;
  }

  const firstPullRequest: FirstPullRequest = { current: null };
  const publishStep = await withPublishRetries({
    ctx,
    attemptPublish: () =>
      publishAttempt({ ctx, prepared, change, token: minted.value, firstPullRequest }),
  });

  if (!publishStep.ok) {
    return publishStep.run;
  }

  if (ctx.claim.run.fixesChecks) {
    await commentFindings({ ctx, token: minted.value, number: publishStep.value.number });
  }

  const run = await succeedRun({ ctx, pullRequest: publishStep.value });

  if (run) {
    await removeWorkspace({ ctx });
  }

  return run;
};
