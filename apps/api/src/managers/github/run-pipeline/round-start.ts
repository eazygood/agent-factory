import { touchesGithubDir, touchesProtectedPath } from '../../../entities/github-path-guard.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import {
  proceed,
  settle,
  type BaseClone,
  type Prepared,
  type RunContext,
  type Step,
} from './context.ts';
import { endRun } from './records.ts';
import { repoSlug } from './repo-address.ts';

// What review rounds and conflict runs share, and what every kind of run starts its sessions from.
export type RoundInput = { ctx: RunContext; token: string; cloned: BaseClone };

export type RoundStart = Pick<
  Prepared,
  'baseCommit' | 'startingPatch' | 'reviewedTree' | 'merge' | 'checkFixTip'
>;

// Null when the branch has no open pull request. A pull request that cannot be looked up, or a
// branch that cannot be fetched, throws.
export const fetchOpenBranchTip = async ({
  ctx,
  token,
  cloned,
}: RoundInput): Promise<{ tip: string | null } | null> => {
  const pullRequest = await ctx.ports.github.findPullRequestByBranch({
    token,
    repo: repoSlug({ ctx }),
    branch: cloned.branch,
    ...ctx.limits,
  });

  if (pullRequest?.state !== 'open' || pullRequest.merged) {
    return null;
  }

  // Fetched after the clone, so the branch's commits are in it from here on.
  const tip = await ctx.ports.git.fetchRemoteBranch({
    dir: cloned.baseClonePath,
    branch: cloned.branch,
    token,
    ...ctx.limits,
  });

  return { tip };
};

const isGuarded = ({ paths, protectedPaths }: { paths: string[]; protectedPaths: string[] }) =>
  touchesGithubDir({ paths }) || touchesProtectedPath({ paths, protectedPaths });

// The pull request's change as the patch the first session starts from, refused when it, or
// `paths`, reaches a guarded file.
export const guardedPatch = async ({
  ctx,
  cloned,
  base,
  head,
  paths,
}: {
  ctx: RunContext;
  cloned: BaseClone;
  base: string;
  head: string;
  paths: string[];
}): Promise<Step<string>> => {
  const { protectedPaths, baseClonePath: dir } = cloned;

  // Whose change it was cannot be told, so the owner finishes such a pull request by hand.
  if (isGuarded({ paths, protectedPaths })) {
    return endRun({ ctx, message: RUN_FAILURES.reviewProtectedPath });
  }

  const patch = await settle({
    ctx,
    what: 'review diff',
    action: () => ctx.ports.git.diffPatch({ dir, base, head, ...ctx.limits }),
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

  return isGuarded({ paths: named.value, protectedPaths })
    ? endRun({ ctx, message: RUN_FAILURES.reviewProtectedPath })
    : proceed(patch.value);
};
