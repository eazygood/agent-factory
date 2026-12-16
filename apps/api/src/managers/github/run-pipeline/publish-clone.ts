import type { Prepared, RunContext } from './context.ts';
import { cloneUrl } from './repo-address.ts';
import type { TestedChange } from './session-run.ts';

export type PublishInput = { ctx: RunContext; prepared: Prepared; token: string };

// A fresh clone, so nothing the agent left in `.git` or a hook can run on the host. The default
// branch may have moved since the checkout, so the branch is cut from the commit the checks ran
// against: the clone keeps full history, so that commit is in it. Publishing any other base would
// publish untested code.
const freshClone = async ({ ctx, prepared, token }: PublishInput): Promise<void> => {
  const { git } = ctx.ports;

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

// The tree that gets pushed has to be the tree the checks passed on. A patch that makes any other
// tree here would publish code nobody tested.
export const checkoutTestedTree = async ({
  ctx,
  prepared,
  change,
  token,
}: PublishInput & { change: TestedChange }): Promise<void> => {
  await freshClone({ ctx, prepared, token });

  const tree = await ctx.ports.git.applyPatch({
    dir: prepared.publishPath,
    patch: change.patch,
    ...ctx.limits,
  });

  if (tree !== change.testedTree) {
    throw new Error(
      `tree mismatch: the checks ran on ${change.testedTree}, the patch makes ${tree}`,
    );
  }
};
