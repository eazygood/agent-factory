import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { proceed, settle, type Step } from './context.ts';
import { couldNotClone, endRun } from './records.ts';
import {
  fetchOpenBranchTip,
  guardedPatch,
  type RoundInput,
  type RoundStart,
} from './round-start.ts';

const startOf = async ({ ctx, token, cloned }: RoundInput) => {
  const tip = (await fetchOpenBranchTip({ ctx, token, cloned }))?.tip;

  if (!tip) {
    return null;
  }

  const dir = cloned.baseClonePath;
  const { git } = ctx.ports;
  const baseCommit = await git.mergeBase({
    dir,
    first: cloned.baseCommit,
    second: tip,
    ...ctx.limits,
  });
  const paths = await git.changedPaths({ dir, base: baseCommit, head: tip, ...ctx.limits });

  return {
    tip,
    baseCommit,
    paths,
    tree: await git.treeOfCommit({ dir, commit: tip, ...ctx.limits }),
  };
};

// Like a review round, except that whatever is at the branch's tip is taken: the run was asked
// for by the owner, on the pull request as it is. A session that ends on the tip's tree changed
// nothing. Every refusal here comes before the first session.
export const prepareCheckFixRound = async ({
  ctx,
  token,
  cloned,
}: RoundInput): Promise<Step<RoundStart>> => {
  const start = await settle({
    ctx,
    what: 'check fix start',
    action: () => startOf({ ctx, token, cloned }),
  });

  if (!start.ok) {
    return couldNotClone({ ctx });
  }

  if (!start.value) {
    return endRun({ ctx, message: RUN_FAILURES.reviewPullRequestClosed });
  }

  const { tip, baseCommit, paths, tree } = start.value;
  const patch = await guardedPatch({ ctx, cloned, base: baseCommit, head: tip, paths });

  return patch.ok
    ? proceed({
        baseCommit,
        startingPatch: patch.value,
        reviewedTree: tree,
        merge: null,
        checkFixTip: tip,
      })
    : patch;
};
