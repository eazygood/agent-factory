import { FACTORY_BRANCH_PREFIX } from '../../../entities/github-webhook.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { PreparedWorkspace } from '../../../entities/workspace-port.ts';
import { attempt, halted, proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { failRun } from './records.ts';
import * as runManager from '../../run-manager.ts';

const GITHUB_URL = 'https://github.com';

export const repoSlug = ({ ctx }: { ctx: RunContext }): string =>
  `${ctx.repo.owner}/${ctx.repo.name}`;

export const cloneUrl = ({ ctx }: { ctx: RunContext }): string =>
  `${GITHUB_URL}/${repoSlug({ ctx })}.git`;

const branchName = ({ ctx }: { ctx: RunContext }): string =>
  `${FACTORY_BRANCH_PREFIX}${ctx.claim.ticket.issueNumber}-run-${ctx.claim.run.id}`;

const lost = (): Step<Prepared> => halted({ run: null });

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

// Any failure in here, a missing installation included, is one class: the repository could not
// be cloned.
const cloneRepo = async ({
  ctx,
  sessionCheckoutPath,
}: {
  ctx: RunContext;
  sessionCheckoutPath: string;
}): Promise<Omit<Prepared, 'publishPath' | 'sessionCheckoutPath' | 'controlPath'>> => {
  const { git, github } = ctx.ports;
  const token = await mintToken({ ctx });
  const defaultBranch =
    ctx.repo.defaultBranch ??
    (await github.fetchDefaultBranch({ token, repo: repoSlug({ ctx }), ...ctx.limits }));
  const branch = branchName({ ctx });

  await git.cloneBranch({
    url: cloneUrl({ ctx }),
    branch: defaultBranch,
    dir: sessionCheckoutPath,
    token,
    ...ctx.limits,
  });
  await git.createBranch({ dir: sessionCheckoutPath, branch, ...ctx.limits });

  const baseCommit = await git.headCommit({ dir: sessionCheckoutPath, ...ctx.limits });

  return { baseCommit, branch, defaultBranch };
};

// The run's workspace and branch are recorded under the fence before anything is cloned into
// them, so a swept run is found out here and nothing further is spent on it.
export const prepareRun = async ({
  ctx,
  workspace,
}: {
  ctx: RunContext;
  workspace: PreparedWorkspace;
}): Promise<Step<Prepared>> => {
  const { sessionCheckoutPath, publishPath, logPath, controlPath } = workspace;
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

  const cloned = await attempt({
    ctx,
    what: 'clone',
    action: () => cloneRepo({ ctx, sessionCheckoutPath }),
  });

  if (!cloned.ok) {
    return halted({ run: await failRun({ ctx, message: RUN_FAILURES.cloneFailed }) });
  }

  const branched = await runManager.recordBranch({
    db: ctx.db,
    runId: ctx.claim.run.id,
    workerId: ctx.workerId,
    branch: cloned.value.branch,
  });

  return branched
    ? proceed({ sessionCheckoutPath, publishPath, controlPath, ...cloned.value })
    : lost();
};
