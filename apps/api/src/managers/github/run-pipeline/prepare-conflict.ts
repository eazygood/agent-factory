import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { proceed, settle, type Step } from './context.ts';
import { couldNotClone, endRun } from './records.ts';
import {
  fetchOpenBranchTip,
  guardedPatch,
  type RoundInput,
  type RoundStart,
} from './round-start.ts';

// Null when the pull request is closed or its branch is gone, which closes it. Whatever is at the
// tip is taken: asking for the run accepts the pull request as it is.
const mergeOf = async ({ ctx, token, cloned }: RoundInput) => {
  const tip = (await fetchOpenBranchTip({ ctx, token, cloned }))?.tip;

  if (!tip) {
    return null;
  }

  const merged = await ctx.ports.git.mergeCommits({
    dir: cloned.baseClonePath,
    ours: cloned.baseCommit,
    theirs: tip,
    ...ctx.limits,
  });

  return { tip, ...merged };
};

// The starting point is the default branch's head plus the merged tree, conflict markers and all.
// Every refusal here comes before the first agent session, so it costs nothing.
export const prepareConflictRound = async ({
  ctx,
  token,
  cloned,
}: RoundInput): Promise<Step<RoundStart>> => {
  const merged = await settle({
    ctx,
    what: 'conflict merge',
    action: () => mergeOf({ ctx, token, cloned }),
  });

  if (!merged.ok) {
    return couldNotClone({ ctx });
  }

  if (!merged.value) {
    return endRun({ ctx, message: RUN_FAILURES.reviewPullRequestClosed });
  }

  const { tip, tree, conflictPaths, needsHandResolution } = merged.value;

  if (needsHandResolution) {
    return endRun({ ctx, message: RUN_FAILURES.conflictNotShowable });
  }

  const { baseCommit, baseClonePath: dir } = cloned;
  const paths = await settle({
    ctx,
    what: 'conflict paths',
    action: () => ctx.ports.git.changedPaths({ dir, base: baseCommit, head: tree, ...ctx.limits }),
  });

  if (!paths.ok) {
    return couldNotClone({ ctx });
  }

  const patch = await guardedPatch({
    ctx,
    cloned,
    base: baseCommit,
    head: tree,
    paths: paths.value,
  });

  return patch.ok
    ? proceed({
        baseCommit,
        startingPatch: patch.value,
        reviewedTree: null,
        merge: { tip, conflictPaths },
      })
    : patch;
};
