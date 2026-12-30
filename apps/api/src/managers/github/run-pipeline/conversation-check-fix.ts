import { FACTORY_BRANCH_PREFIX } from '../../../entities/github-webhook.ts';
import type { FailedCheckLog } from '../../../entities/check-fix.ts';
import type { RunContext } from './context.ts';
import { repoSlug } from './repo-address.ts';

// Null when the branch has no open pull request. What GitHub says is redacted here, once, so
// nothing later has to remember to: the prompt wraps and caps it.
export const failedChecksOf = async ({
  ctx,
  token,
}: {
  ctx: RunContext;
  token: string;
}): Promise<FailedCheckLog[] | null> => {
  const repo = repoSlug({ ctx });
  const pullRequest = await ctx.ports.github.findPullRequestByBranch({
    token,
    repo,
    branch: `${FACTORY_BRANCH_PREFIX}${ctx.claim.ticket.issueNumber}`,
    ...ctx.limits,
  });

  if (pullRequest?.state !== 'open' || pullRequest.merged) {
    return null;
  }

  const checks = await ctx.ports.github.fetchFailedChecks({
    token,
    repo,
    number: pullRequest.number,
    ...ctx.limits,
  });

  return checks.map(({ name, logTail }) => ({
    name: ctx.runLog.redact(name),
    logTail: ctx.runLog.redact(logTail),
  }));
};
