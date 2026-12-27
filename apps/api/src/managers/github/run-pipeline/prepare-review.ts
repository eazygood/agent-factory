import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { RunReview } from '../../../entities/run.ts';
import { proceed, settle, type RunContext, type Step } from './context.ts';
import { couldNotClone, endRun } from './records.ts';
import {
  fetchOpenBranchTip,
  guardedPatch,
  type RoundInput,
  type RoundStart,
} from './round-start.ts';
import * as runManager from '../../run-manager.ts';

type ReviewInput = RoundInput & { review: RunReview };

// The only commits a review round may find at the tip of its branch: the one the review looked
// at, and what was pushed for the same review, which covers a worker that died after its push.
export const findReviewTips = async ({
  ctx,
  review,
}: {
  ctx: RunContext;
  review: RunReview;
}): Promise<string[]> => [
  review.commit,
  ...(await runManager.findPushedCommitsForReview({
    db: ctx.db,
    ticketId: ctx.claim.ticket.id,
    reviewId: review.id,
  })),
];

const refusalOf = async (input: ReviewInput): Promise<string | null> => {
  const open = await fetchOpenBranchTip(input);

  if (!open) {
    return RUN_FAILURES.reviewPullRequestClosed;
  }

  const { tip } = open;

  if (tip === null || !(await findReviewTips(input)).includes(tip)) {
    return RUN_FAILURES.reviewBranchMoved;
  }

  return null;
};

// The merge base, not the default branch's head: the reviewed code always applies to it, and the
// commit picks up none of what was merged since.
const baseOfRound = async ({ ctx, cloned, review }: ReviewInput) => {
  const dir = cloned.baseClonePath;
  const baseCommit = await ctx.ports.git.mergeBase({
    dir,
    first: cloned.baseCommit,
    second: review.commit,
    ...ctx.limits,
  });
  const paths = await ctx.ports.git.changedPaths({
    dir,
    base: baseCommit,
    head: review.commit,
    ...ctx.limits,
  });

  return { baseCommit, paths };
};

// Every refusal here comes before the first agent session, so it costs nothing.
export const prepareReviewRound = async ({
  ctx,
  token,
  cloned,
}: RoundInput): Promise<Step<RoundStart>> => {
  const { review } = ctx.claim.run;

  if (!review) {
    throw new Error(`Run ${ctx.claim.run.id} answers no review`);
  }

  const input = { ctx, token, cloned, review };
  const checked = await settle({ ctx, what: 'review check', action: () => refusalOf(input) });

  if (!checked.ok) {
    return couldNotClone({ ctx });
  }

  if (checked.value !== null) {
    return endRun({ ctx, message: checked.value });
  }

  const based = await settle({ ctx, what: 'review base', action: () => baseOfRound(input) });

  if (!based.ok) {
    return couldNotClone({ ctx });
  }

  const { baseCommit, paths } = based.value;
  const patch = await guardedPatch({ ctx, cloned, base: baseCommit, head: review.commit, paths });

  if (!patch.ok) {
    return patch;
  }

  const tree = await settle({
    ctx,
    what: 'reviewed tree',
    action: () =>
      ctx.ports.git.treeOfCommit({
        dir: cloned.baseClonePath,
        commit: review.commit,
        ...ctx.limits,
      }),
  });

  return tree.ok
    ? proceed({ baseCommit, startingPatch: patch.value, reviewedTree: tree.value, merge: null })
    : couldNotClone({ ctx });
};
