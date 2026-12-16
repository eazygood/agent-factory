import { touchesGithubDir } from '../../../entities/github-path-guard.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import * as runManager from '../../run-manager.ts';
import { commitSubject, refuse } from './commit.ts';
import { attempt, halted, proceed, type Step } from './context.ts';
import { checkoutTestedTree, type PublishInput } from './publish-clone.ts';
import type { TestedChange } from './session-run.ts';

// Every commit the factory pushes is recorded first, so a tip that no run of this ticket recorded
// came from someone else, and the factory never builds on it or pushes over it. The read comes
// after the fetch: a commit another worker pushed in between would look foreign.
const findBranchTip = async ({
  ctx,
  prepared,
  token,
}: PublishInput): Promise<Step<string | null>> => {
  const fetched = await attempt({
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
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  const tip = fetched.value;

  if (tip === null) {
    return proceed(null);
  }

  const recorded = await runManager.findPushedCommitsForTicket({
    db: ctx.db,
    ticketId: ctx.claim.ticket.id,
  });

  if (!recorded.includes(tip)) {
    ctx.runLog.write(`Refused: ${prepared.branch} is at ${tip}, which the factory did not make`);

    return refuse({ ctx, message: RUN_FAILURES.foreignCommits });
  }

  return proceed(tip);
};

// A retry after a push whose answer never came back finds this run's own commit at the tip, with
// the tested tree. That commit is pushed again as it is: a second one would only stack on it.
const reusableTip = async ({
  ctx,
  prepared,
  change,
  tip,
  ownCommits,
}: Omit<PublishInput, 'token'> & {
  change: TestedChange;
  tip: string | null;
  ownCommits: string[];
}): Promise<string | null> => {
  if (tip === null || !ownCommits.includes(tip)) {
    return null;
  }

  const tree = await ctx.ports.git.treeOfCommit({
    dir: prepared.publishPath,
    commit: tip,
    ...ctx.limits,
  });

  return tree === change.testedTree ? tip : null;
};

// The tested tree on top of the branch's tip, with the base the tree was tested on as the second
// parent, so a push of it fast-forwards and the history says what the tree was cut from.
const mergeCommit = async ({
  ctx,
  prepared,
  change,
  tip,
}: Omit<PublishInput, 'token'> & { change: TestedChange; tip: string | null }): Promise<string> =>
  ctx.ports.git.createCommitFromTree({
    dir: prepared.publishPath,
    tree: change.testedTree,
    parents: tip === null ? [prepared.baseCommit] : [tip, prepared.baseCommit],
    message: commitSubject({ ctx }),
    author: await ctx.ports.github.botIdentity(ctx.limits),
    ...ctx.limits,
  });

// Gate two reads what the commit changes against the base, exactly, and runs before the push
// whatever gate one said.
const checkChangedPaths = async ({
  ctx,
  prepared,
  commit,
}: Omit<PublishInput, 'token'> & { commit: string }): Promise<Step<'checked'>> => {
  const changed = await attempt({
    ctx,
    what: 'changed paths',
    action: () =>
      ctx.ports.git.changedPaths({
        dir: prepared.publishPath,
        base: prepared.baseCommit,
        head: commit,
        ...ctx.limits,
      }),
  });

  if (!changed.ok) {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  if (changed.value.length === 0) {
    return refuse({ ctx, message: RUN_FAILURES.nothingChanged });
  }

  if (touchesGithubDir({ paths: changed.value })) {
    ctx.runLog.write('Refused: the commit changes a path under .github/');

    return refuse({ ctx, message: RUN_FAILURES.githubDirChanged });
  }

  return proceed('checked');
};

// The commit to push: built, gated and recorded, but not pushed. Null from a step means the lease
// was lost.
export const buildPublishCommit = async ({
  ctx,
  prepared,
  change,
  token,
}: PublishInput & { change: TestedChange }): Promise<Step<string>> => {
  const checkedOut = await attempt({
    ctx,
    what: 'publish clone',
    action: () => checkoutTestedTree({ ctx, prepared, change, token }),
  });

  if (!checkedOut.ok) {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  const tip = await findBranchTip({ ctx, prepared, token });

  if (!tip.ok) {
    return tip;
  }

  // Read afresh, not from the claim: the claim's copy is from before an earlier attempt.
  const run = await runManager.findOne({ db: ctx.db, runId: ctx.claim.run.id });
  const ownCommits = run?.pushedCommits ?? [];
  const built = await attempt({
    ctx,
    what: 'commit',
    action: async () =>
      (await reusableTip({ ctx, prepared, change, tip: tip.value, ownCommits })) ??
      mergeCommit({ ctx, prepared, change, tip: tip.value }),
  });

  if (!built.ok) {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  const checked = await checkChangedPaths({ ctx, prepared, commit: built.value });

  if (!checked.ok) {
    return checked;
  }

  const recorded = await runManager.appendPushedCommit({
    db: ctx.db,
    runId: ctx.claim.run.id,
    workerId: ctx.workerId,
    commit: built.value,
  });

  return recorded ? proceed(built.value) : halted({ run: null });
};
