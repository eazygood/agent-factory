import { touchesGithubDir, touchesProtectedPath } from '../../../entities/github-path-guard.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { RunReview } from '../../../entities/run.ts';
import { proceed, settle, type BaseClone, type RunContext, type Step } from './context.ts';
import { couldNotClone, endRun } from './records.ts';
import { repoSlug } from './repo-address.ts';
import * as runManager from '../../run-manager.ts';

type RoundInput = { ctx: RunContext; token: string; cloned: BaseClone; review: RunReview };

type RoundStart = { baseCommit: string; startingPatch: string; reviewedTree: string };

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

// A pull request that cannot be looked up, or a branch that cannot be fetched, throws.
const refusalOf = async ({ ctx, token, cloned, review }: RoundInput): Promise<string | null> => {
  const pullRequest = await ctx.ports.github.findPullRequestByBranch({
    token,
    repo: repoSlug({ ctx }),
    branch: cloned.branch,
    ...ctx.limits,
  });

  if (pullRequest?.state !== 'open' || pullRequest.merged) {
    return RUN_FAILURES.reviewPullRequestClosed;
  }

  // Fetched after the clone, so the reviewed commit is in it from here on.
  const tip = await ctx.ports.git.fetchRemoteBranch({
    dir: cloned.baseClonePath,
    branch: cloned.branch,
    token,
    ...ctx.limits,
  });

  if (tip === null || !(await findReviewTips({ ctx, review })).includes(tip)) {
    return RUN_FAILURES.reviewBranchMoved;
  }

  return null;
};

// The merge base, not the default branch's head: the reviewed code always applies to it, and the
// commit picks up none of what was merged since.
const baseOfRound = async ({ ctx, cloned, review }: RoundInput) => {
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

const isGuarded = ({ paths, protectedPaths }: { paths: string[]; protectedPaths: string[] }) =>
  touchesGithubDir({ paths }) || touchesProtectedPath({ paths, protectedPaths });

// Every refusal here comes before the first agent session, so it costs nothing.
export const prepareReviewRound = async ({
  ctx,
  token,
  cloned,
}: Omit<RoundInput, 'review'>): Promise<Step<RoundStart>> => {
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
  const { protectedPaths, baseClonePath: dir } = cloned;

  // Whose change it was cannot be told, so the owner finishes such a pull request by hand.
  if (isGuarded({ paths, protectedPaths })) {
    return endRun({ ctx, message: RUN_FAILURES.reviewProtectedPath });
  }

  const patch = await settle({
    ctx,
    what: 'review diff',
    action: () =>
      ctx.ports.git.diffPatch({ dir, base: baseCommit, head: review.commit, ...ctx.limits }),
  });

  if (!patch.ok) {
    return endRun({ ctx, message: RUN_FAILURES.reviewDiffUnusable });
  }

  // The gate every session's patch passes reads the text and over-reports: a patch it would
  // refuse later is refused now, before anything is spent on it.
  const named = await settle({
    ctx,
    what: 'review patch paths',
    action: () => ctx.ports.git.exportPatchPaths({ patch: patch.value }),
  });

  if (!named.ok) {
    return endRun({ ctx, message: RUN_FAILURES.reviewDiffUnusable });
  }

  if (isGuarded({ paths: named.value, protectedPaths })) {
    return endRun({ ctx, message: RUN_FAILURES.reviewProtectedPath });
  }

  const tree = await settle({
    ctx,
    what: 'reviewed tree',
    action: () => ctx.ports.git.treeOfCommit({ dir, commit: review.commit, ...ctx.limits }),
  });

  return tree.ok
    ? proceed({ baseCommit, startingPatch: patch.value, reviewedTree: tree.value })
    : couldNotClone({ ctx });
};
