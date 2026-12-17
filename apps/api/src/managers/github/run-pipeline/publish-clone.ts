import type { Prepared, RunContext } from './context.ts';
import { cloneUrl } from './repo-address.ts';
import type { TestedChange } from './agent-session.ts';

// Where a publish works: the run's context and the workspace and branch prepared for it.
export type PublishTarget = { ctx: RunContext; prepared: Prepared };

// A fresh clone, so nothing the agent left in `.git` or a hook can run on the host. An earlier
// attempt of this claim left its clone behind, and git refuses to clone into a directory that is
// not empty, so the directory is emptied first. The default branch may have moved since the
// checkout, so the branch is cut from the commit the checks ran against: the clone keeps full
// history, so that commit is in it. Publishing any other base would publish untested code.
const freshClone = async ({
  ctx,
  prepared,
  token,
}: PublishTarget & { token: string }): Promise<void> => {
  const { git, workspace } = ctx.ports;

  // The port finds the directory from the run and the claim; `prepared.publishPath` came from the
  // same pair when the workspace was prepared, so both name one directory.
  await workspace.resetCheckout({
    runId: ctx.claim.run.id,
    claimNumber: ctx.claim.run.claimCount,
    checkout: 'publish',
  });
  await git.cloneBranch({
    url: cloneUrl({ ctx }),
    branch: prepared.defaultBranch,
    dir: prepared.publishPath,
    token,
    ...ctx.limits,
  });

  // git refuses a start point that is not a commit in this clone; the check after it holds a port
  // that ignored the start point to the same base.
  await git.createBranch({
    dir: prepared.publishPath,
    branch: prepared.branch,
    startPoint: prepared.baseCommit,
    ...ctx.limits,
  });

  const head = await git.headCommit({ dir: prepared.publishPath, ...ctx.limits });

  if (head !== prepared.baseCommit) {
    throw new Error('The publish clone is not on the commit the checks ran against');
  }
};

// Resolves with the tree the patch makes, which the caller holds to the tree the checks passed on:
// a patch that makes any other tree here would publish code nobody tested.
export const checkoutPatchedTree = async ({
  ctx,
  prepared,
  change,
  token,
}: PublishTarget & { change: TestedChange; token: string }): Promise<string> => {
  await freshClone({ ctx, prepared, token });

  return ctx.ports.git.applyPatch({
    dir: prepared.publishPath,
    patch: change.patch,
    ...ctx.limits,
  });
};
