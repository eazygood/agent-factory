import { FACTORY_BRANCH_PREFIX } from '../../../entities/github-webhook.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { Ticket } from '../../../entities/ticket.ts';
import type { PreparedWorkspace } from '../../../entities/workspace-port.ts';
import { attempt, halted, proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { refreshIssue } from './issue-refresh.ts';
import { failRun } from './records.ts';
import { cloneUrl, repoSlug } from './repo-address.ts';
import * as runManager from '../../run-manager.ts';

// What a claim has ready for its sessions, and the ticket as the issue reads now.
export type PreparedClaim = { prepared: Prepared; ticket: Ticket };

type BaseClone = Pick<Prepared, 'baseCommit' | 'defaultBranch' | 'branch'>;

// One branch per issue, so a later claim or retry of the same issue publishes to the same one.
const branchName = ({ ctx }: { ctx: RunContext }): string =>
  `${FACTORY_BRANCH_PREFIX}${ctx.claim.ticket.issueNumber}`;

const lost = (): Step<PreparedClaim> => halted({ run: null });

// A token, an issue fetch or a clone that fails, a missing installation included, is one class:
// the repository could not be cloned.
const couldNotClone = async ({ ctx }: { ctx: RunContext }): Promise<Step<PreparedClaim>> =>
  halted({ run: await failRun({ ctx, message: RUN_FAILURES.cloneFailed }) });

// The token is registered as a secret the moment it exists, before anything can use or log it.
export const mintToken = async ({ ctx }: { ctx: RunContext }): Promise<string> => {
  const { installationId } = ctx.repo;

  if (installationId === null) {
    throw new Error('The repository has no GitHub App installation');
  }

  const token = await ctx.ports.github.mintInstallationToken({
    installationId,
    repo: repoSlug({ ctx }),
    ...ctx.limits,
  });

  ctx.runLog.addSecret(token);

  return token;
};

// The base clone stays on the host: nothing the agent runs ever sees it, and each session's
// checkout is cut from it at `baseCommit`.
const cloneBase = async ({
  ctx,
  token,
  workspace,
}: {
  ctx: RunContext;
  token: string;
  workspace: PreparedWorkspace;
}): Promise<BaseClone> => {
  const { git, github } = ctx.ports;
  const { baseClonePath, sessionCheckoutPath } = workspace;
  const defaultBranch =
    ctx.repo.defaultBranch ??
    (await github.fetchDefaultBranch({ token, repo: repoSlug({ ctx }), ...ctx.limits }));
  const branch = branchName({ ctx });

  await git.cloneBranch({
    url: cloneUrl({ ctx }),
    branch: defaultBranch,
    dir: baseClonePath,
    token,
    ...ctx.limits,
  });

  const baseCommit = await git.headCommit({ dir: baseClonePath, ...ctx.limits });

  // A bridge: the session loop's own per-session checkouts replace these two calls, and until
  // then the one agent session works in this checkout.
  await git.cloneLocal({
    sourceDir: baseClonePath,
    dir: sessionCheckoutPath,
    commit: baseCommit,
    ...ctx.limits,
  });
  await git.createBranch({ dir: sessionCheckoutPath, branch, ...ctx.limits });

  return { baseCommit, defaultBranch, branch };
};

// The run's workspace and branch are recorded under the fence before anything is cloned into
// them, so a swept run is found out here and nothing further is spent on it. The order is the
// token, the issue as it reads now, then the clone: a closed issue costs no clone.
export const prepareRun = async ({
  ctx,
  workspace,
}: {
  ctx: RunContext;
  workspace: PreparedWorkspace;
}): Promise<Step<PreparedClaim>> => {
  const { sessionCheckoutPath, logPath } = workspace;
  const recorded = await runManager.recordWorkspace({
    db: ctx.db,
    runId: ctx.claim.run.id,
    workerId: ctx.workerId,
    workspacePath: sessionCheckoutPath,
    logPath,
  });

  if (!recorded) {
    return lost();
  }

  const minted = await attempt({ ctx, what: 'token', action: () => mintToken({ ctx }) });

  if (!minted.ok) {
    return couldNotClone({ ctx });
  }

  const token = minted.value;
  const refreshed = await refreshIssue({ ctx, token });

  if (!refreshed.ok) {
    return refreshed;
  }

  const cloned = await attempt({
    ctx,
    what: 'clone',
    action: () => cloneBase({ ctx, token, workspace }),
  });

  if (!cloned.ok) {
    return couldNotClone({ ctx });
  }

  const branched = await runManager.recordBranch({
    db: ctx.db,
    runId: ctx.claim.run.id,
    workerId: ctx.workerId,
    branch: cloned.value.branch,
  });

  if (!branched) {
    return lost();
  }

  const { baseClonePath, checkCheckoutPath, publishPath, controlPath } = workspace;

  return proceed({
    prepared: {
      baseClonePath,
      sessionCheckoutPath,
      checkCheckoutPath,
      publishPath,
      controlPath,
      ...cloned.value,
    },
    ticket: refreshed.value,
  });
};
