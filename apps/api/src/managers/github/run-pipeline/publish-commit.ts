import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import * as runManager from '../../run-manager.ts';
import { commitSubject } from './commit.ts';
import { attempt } from './context.ts';
import {
  publishDone,
  publishEnded,
  publishRetryable,
  type PublishAttemptResult,
} from './publish-attempt.ts';
import { checkChangedPaths } from './publish-changed-paths.ts';
import { checkoutPatchedTree, type PublishTarget } from './publish-clone.ts';
import { endRun } from './records.ts';
import type { TestedChange } from './agent-session.ts';

// Every commit the factory pushes is recorded first, so a tip that no run of this ticket recorded
// came from someone else, and the factory never builds on it or pushes over it. The recorded
// commits are read after the fetch because a commit is recorded before it is pushed: whatever
// the fetch returned is already recorded, while a list read earlier could miss it.
const findTrustedBranchTip = async ({
  ctx,
  prepared,
  token,
}: PublishTarget & { token: string }): Promise<PublishAttemptResult<string | null>> => {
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
    return publishRetryable;
  }

  const tip = fetched.value;

  if (tip === null) {
    return publishDone(null);
  }

  const recorded = await runManager.findPushedCommitsForTicket({
    db: ctx.db,
    ticketId: ctx.claim.ticket.id,
  });

  if (!recorded.includes(tip)) {
    ctx.runLog.write(`Refused: ${prepared.branch} is at ${tip}, which the factory did not make`);

    return publishEnded(await endRun({ ctx, message: RUN_FAILURES.foreignCommits }));
  }

  return publishDone(tip);
};

// A retry after a push whose answer never came back finds this run's own commit at the tip, with
// the tested tree. That commit is pushed again as it is: a second one would only stack on it.
const reusableTip = async ({
  ctx,
  prepared,
  change,
  tip,
  ownCommits,
}: PublishTarget & {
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
const commitTestedTree = async ({
  ctx,
  prepared,
  change,
  tip,
}: PublishTarget & { change: TestedChange; tip: string | null }): Promise<string> =>
  ctx.ports.git.createCommitFromTree({
    dir: prepared.publishPath,
    tree: change.testedTree,
    parents: tip === null ? [prepared.baseCommit] : [tip, prepared.baseCommit],
    message: commitSubject({ ctx }),
    author: await ctx.ports.github.botIdentity(ctx.limits),
    ...ctx.limits,
  });

// The commit to push: built, gated and recorded, but not pushed. A transient failure is retryable
// and writes nothing; one that every attempt would repeat ends the run.
export const buildPublishCommit = async ({
  ctx,
  prepared,
  change,
  token,
}: PublishTarget & {
  change: TestedChange;
  token: string;
}): Promise<PublishAttemptResult<string>> => {
  const patchedTree = await attempt({
    ctx,
    what: 'publish clone',
    action: () => checkoutPatchedTree({ ctx, prepared, change, token }),
  });

  if (!patchedTree.ok) {
    return publishRetryable;
  }

  // The patch makes the same tree every time, so a second attempt would only fail the same way.
  if (patchedTree.value !== change.testedTree) {
    ctx.runLog.write(
      `tree mismatch: the checks ran on ${change.testedTree}, the patch makes ${patchedTree.value}`,
    );

    return publishEnded(await endRun({ ctx, message: RUN_FAILURES.publishFailed }));
  }

  const tip = await findTrustedBranchTip({ ctx, prepared, token });

  if (tip.outcome !== 'done') {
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
      commitTestedTree({ ctx, prepared, change, tip: tip.value }),
  });

  if (!built.ok) {
    return publishRetryable;
  }

  const checked = await checkChangedPaths({ ctx, prepared, commit: built.value });

  if (checked.outcome !== 'done') {
    return checked;
  }

  const recorded = await runManager.appendPushedCommit({
    db: ctx.db,
    runId: ctx.claim.run.id,
    workerId: ctx.workerId,
    commit: built.value,
  });

  return recorded ? publishDone(built.value) : publishEnded({ run: null });
};
