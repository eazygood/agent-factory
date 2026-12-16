import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { Run } from '../../../entities/run.ts';
import type { CheckReport } from './checks.ts';
import { attempt, halted, proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { refuse } from './commit.ts';
import { mintToken } from './prepare.ts';
import { buildPublishCommit } from './publish-commit.ts';
import { recordOpenedPullRequest, succeedRun } from './records.ts';
import { repoSlug } from './repo-address.ts';
import type { TestedChange } from './session-run.ts';
import * as runManager from '../../run-manager.ts';

const pullRequestBody = ({ ctx, reports }: { ctx: RunContext; reports: CheckReport[] }): string =>
  [
    `Automated change for issue #${ctx.claim.ticket.issueNumber}.`,
    reports.map(({ name, exitCode }) => `- ${name}: exit ${exitCode}`).join('\n'),
    `Checks were run by Agent Factory on ${ctx.workerId}.`,
    `Closes #${ctx.claim.ticket.issueNumber}`,
  ].join('\n\n');

// A renewal that matches no row means the sweep took the run: nothing more may be published.
const stillOwned = async ({ ctx }: { ctx: RunContext }): Promise<boolean> =>
  Boolean(
    await runManager.renewLease({ db: ctx.db, runId: ctx.claim.run.id, workerId: ctx.workerId }),
  );

// The last await before a write to GitHub. No adapter is trusted to honour the signal, and a push
// or a pull request cannot be taken back, so a stop is looked for here, after the renewal, with
// nothing awaited between this check and the call it guards.
const clearToPublish = async ({ ctx }: { ctx: RunContext }): Promise<Step<'clear'>> => {
  if (!(await stillOwned({ ctx }))) {
    return halted({ run: null });
  }

  if (ctx.signal.aborted) {
    return refuse({ ctx, message: RUN_FAILURES.stoppedByOperator });
  }

  return proceed('clear');
};

const openPullRequest = ({
  ctx,
  prepared,
  reports,
  token,
}: {
  ctx: RunContext;
  prepared: Prepared;
  reports: CheckReport[];
  token: string;
}) =>
  attempt({
    ctx,
    what: 'pull request',
    action: async () => {
      const pullRequest = await ctx.ports.github.openPullRequest({
        token,
        repo: repoSlug({ ctx }),
        head: prepared.branch,
        base: prepared.defaultBranch,
        title: ctx.claim.ticket.title,
        body: pullRequestBody({ ctx, reports }),
        ...ctx.limits,
      });

      ctx.runLog.write(`Opened pull request ${pullRequest.url}`);

      return pullRequest;
    },
  });

const requestReview = ({
  ctx,
  number,
  token,
}: {
  ctx: RunContext;
  number: number;
  token: string;
}) =>
  attempt({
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
  await attempt({
    ctx,
    what: 'workspace removal',
    action: () => ctx.ports.workspace.remove({ runId: ctx.claim.run.id }),
  });
};

// Null means the lease was lost at one of the two ownership checks, or in a fenced write. The
// branch name goes to the run log, never the timeline. The change is what the checks passed on.
export const publishRun = async ({
  ctx,
  prepared,
  change,
}: {
  ctx: RunContext;
  prepared: Prepared;
  change: TestedChange;
}): Promise<Run | null> => {
  const minted = await attempt({ ctx, what: 'token', action: () => mintToken({ ctx }) });

  if (!minted.ok) {
    return (await refuse({ ctx, message: RUN_FAILURES.publishFailed })).run;
  }

  const token = minted.value;
  const commit = await buildPublishCommit({ ctx, prepared, change, token });

  if (!commit.ok) {
    return commit.run;
  }

  const beforePush = await clearToPublish({ ctx });

  if (!beforePush.ok) {
    return beforePush.run;
  }

  const pushed = await attempt({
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
    return (await refuse({ ctx, message: RUN_FAILURES.publishFailed })).run;
  }

  ctx.runLog.write(`Pushed branch ${prepared.branch}`);

  const beforePullRequest = await clearToPublish({ ctx });

  if (!beforePullRequest.ok) {
    return beforePullRequest.run;
  }

  const opened = await openPullRequest({ ctx, prepared, reports: change.reports, token });

  if (!opened.ok) {
    return (await refuse({ ctx, message: RUN_FAILURES.publishFailed })).run;
  }

  if (!(await recordOpenedPullRequest({ ctx, pullRequest: opened.value }))) {
    return null;
  }

  const reviewed = await requestReview({ ctx, number: opened.value.number, token });

  if (!reviewed.ok) {
    return (await refuse({ ctx, message: RUN_FAILURES.publishFailed })).run;
  }

  const run = await succeedRun({ ctx, pullRequest: opened.value });

  if (run) {
    await removeWorkspace({ ctx });
  }

  return run;
};
