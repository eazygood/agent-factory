import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { GithubRequestError } from '../../../errors/github-request-error.ts';
import type { CheckReport } from './checks.ts';
import { proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { clearToPublish } from './publish-clearance.ts';
import { endRun } from './records.ts';
import { repoSlug } from './repo-address.ts';

const HTTP_UNPROCESSABLE_ENTITY = 422;

export type PublishedPullRequest = {
  number: number;
  url: string;
  change: 'opened' | 'updated' | 'reopened';
};

// What the run's first try did to its pull request, kept across the tries of one claim. A later
// try finds that pull request open and calls the same work an update, so the first change is the
// one the run records.
export type FirstPullRequest = { current: PublishedPullRequest | null };

export const carryFirstChange = ({
  first,
  pullRequest,
}: {
  first: FirstPullRequest;
  pullRequest: PublishedPullRequest;
}): PublishedPullRequest => {
  if (first.current?.number !== pullRequest.number) {
    first.current = pullRequest;
  }

  return first.current;
};

type PullRequestInput = {
  ctx: RunContext;
  prepared: Prepared;
  reports: CheckReport[];
  token: string;
};

const pullRequestBody = ({ ctx, reports }: { ctx: RunContext; reports: CheckReport[] }): string =>
  [
    `Automated change for issue #${ctx.claim.ticket.issueNumber}.`,
    reports.map(({ name, exitCode }) => `- ${name}: exit ${exitCode}`).join('\n'),
    `Checks were run by Agent Factory on ${ctx.workerId}.`,
    `Closes #${ctx.claim.ticket.issueNumber}`,
  ].join('\n\n');

// GitHub answers 422 to a reopen when the pull request's branch no longer exists on it.
const isReopenRefused = ({ error }: { error: unknown }): boolean =>
  error instanceof GithubRequestError && error.status === HTTP_UNPROCESSABLE_ENTITY;

// Each GitHub write is cleared by the function that makes it, so no path to it can skip the
// check, and the call is the first thing awaited once the clearance returns.
const openNewPullRequest = async ({
  ctx,
  prepared,
  reports,
  token,
}: PullRequestInput): Promise<Step<PublishedPullRequest>> => {
  const cleared = await clearToPublish({ ctx });

  if (!cleared.ok) {
    return cleared;
  }

  const opened = await ctx.ports.github.openPullRequest({
    token,
    repo: repoSlug({ ctx }),
    head: prepared.branch,
    base: prepared.defaultBranch,
    title: ctx.claim.ticket.title,
    body: pullRequestBody({ ctx, reports }),
    ...ctx.limits,
  });

  ctx.runLog.write(`Opened pull request ${opened.url}`);

  return proceed({ ...opened, change: 'opened' });
};

const updateDescription = async ({
  ctx,
  reports,
  token,
  number,
  reopen,
}: Omit<PullRequestInput, 'prepared'> & {
  number: number;
  reopen: boolean;
}): Promise<Step<'written'>> => {
  const cleared = await clearToPublish({ ctx });

  if (!cleared.ok) {
    return cleared;
  }

  await ctx.ports.github.updatePullRequest({
    token,
    repo: repoSlug({ ctx }),
    number,
    body: pullRequestBody({ ctx, reports }),
    reopen,
    ...ctx.limits,
  });

  return proceed('written');
};

// A pull request that cannot be reopened has lost its branch for good, so the new one is opened
// from the branch this publish has just pushed.
const reopenPullRequest = async ({
  number,
  url,
  ...input
}: PullRequestInput & { number: number; url: string }): Promise<Step<PublishedPullRequest>> => {
  try {
    const reopened = await updateDescription({ ...input, number, reopen: true });

    if (!reopened.ok) {
      return reopened;
    }
  } catch (error: unknown) {
    if (!isReopenRefused({ error })) {
      throw error;
    }

    input.ctx.runLog.write(`Pull request #${number} cannot be reopened; opening a new one`);

    return openNewPullRequest(input);
  }

  input.ctx.runLog.write(`Reopened pull request ${url}`);

  return proceed({ number, url, change: 'reopened' });
};

type BranchInput = Omit<PullRequestInput, 'reports'>;

const findBranchPullRequest = ({ ctx, prepared, token }: BranchInput) =>
  ctx.ports.github.findPullRequestByBranch({
    token,
    repo: repoSlug({ ctx }),
    branch: prepared.branch,
    ...ctx.limits,
  });

// A merged pull request is final, so no retry would get past it.
const endMerged = ({ ctx, prepared, number }: BranchInput & { number: number }) => {
  ctx.runLog.write(`Pull request #${number} on ${prepared.branch} is already merged`);

  return endRun({ ctx, message: RUN_FAILURES.publishFailed });
};

// Asked before the push: a push onto a merged branch cannot be taken back, and recreates the
// branch when GitHub deleted it. Throws on a GitHub failure, which a retry may get past.
export const refuseMergedPullRequest = async (input: BranchInput): Promise<Step<'not_merged'>> => {
  const existing = await findBranchPullRequest(input);

  return existing?.merged
    ? endMerged({ ...input, number: existing.number })
    : proceed('not_merged');
};

// One pull request per issue, found by its branch: an open one gets the new description, a closed
// one is reopened, and a branch that never had one gets a new one. Throws on a GitHub failure,
// which a retry may get past. A stop, a lost lease or a pull request merged since the push comes
// back as a halted step: no retry changes any of them.
export const upsertPullRequest = async (
  input: PullRequestInput,
): Promise<Step<PublishedPullRequest>> => {
  const existing = await findBranchPullRequest(input);

  if (existing === null) {
    return openNewPullRequest(input);
  }

  if (existing.merged) {
    return endMerged({ ...input, number: existing.number });
  }

  if (existing.state === 'closed') {
    return reopenPullRequest({ ...input, number: existing.number, url: existing.url });
  }

  const updated = await updateDescription({ ...input, number: existing.number, reopen: false });

  if (!updated.ok) {
    return updated;
  }

  input.ctx.runLog.write(`Updated pull request ${existing.url}`);

  return proceed({ number: existing.number, url: existing.url, change: 'updated' });
};
