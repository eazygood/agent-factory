import { GithubRequestError } from '../../../errors/github-request-error.ts';
import type { CheckReport } from './checks.ts';
import type { Prepared, RunContext } from './context.ts';
import { repoSlug } from './repo-address.ts';

const HTTP_UNPROCESSABLE_ENTITY = 422;

export type PublishedPullRequest = {
  number: number;
  url: string;
  change: 'opened' | 'updated' | 'reopened';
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

const openNewPullRequest = async ({
  ctx,
  prepared,
  reports,
  token,
}: PullRequestInput): Promise<PublishedPullRequest> => {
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

  return { ...opened, change: 'opened' };
};

const updateDescription = ({
  ctx,
  reports,
  token,
  number,
  reopen,
}: Omit<PullRequestInput, 'prepared'> & { number: number; reopen: boolean }): Promise<void> =>
  ctx.ports.github.updatePullRequest({
    token,
    repo: repoSlug({ ctx }),
    number,
    body: pullRequestBody({ ctx, reports }),
    reopen,
    ...ctx.limits,
  });

// A pull request that cannot be reopened has lost its branch for good, so the new one is opened
// from the branch this publish has just pushed.
const reopenPullRequest = async ({
  number,
  url,
  ...input
}: PullRequestInput & { number: number; url: string }): Promise<PublishedPullRequest> => {
  try {
    await updateDescription({ ...input, number, reopen: true });
  } catch (error: unknown) {
    if (!isReopenRefused({ error })) {
      throw error;
    }

    input.ctx.runLog.write(`Pull request #${number} cannot be reopened; opening a new one`);

    return openNewPullRequest(input);
  }

  input.ctx.runLog.write(`Reopened pull request ${url}`);

  return { number, url, change: 'reopened' };
};

// One pull request per issue, found by its branch: an open one gets the new description, a closed
// one is reopened, and a branch that never had one gets a new one. Throws on a GitHub failure.
export const upsertPullRequest = async (input: PullRequestInput): Promise<PublishedPullRequest> => {
  const { ctx, prepared, token } = input;
  const existing = await ctx.ports.github.findPullRequestByBranch({
    token,
    repo: repoSlug({ ctx }),
    branch: prepared.branch,
    ...ctx.limits,
  });

  if (existing === null) {
    return openNewPullRequest(input);
  }

  if (existing.merged) {
    throw new Error(`Pull request #${existing.number} on ${prepared.branch} is already merged`);
  }

  if (existing.state === 'closed') {
    return reopenPullRequest({ ...input, number: existing.number, url: existing.url });
  }

  await updateDescription({ ...input, number: existing.number, reopen: false });
  ctx.runLog.write(`Updated pull request ${existing.url}`);

  return { number: existing.number, url: existing.url, change: 'updated' };
};
