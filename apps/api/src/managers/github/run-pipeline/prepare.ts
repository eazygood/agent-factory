import { parseProtectedPaths, PROTECTED_PATHS_FILE } from '../../../entities/github-path-guard.ts';
import { FACTORY_BRANCH_PREFIX } from '../../../entities/github-webhook.ts';
import type { Ticket } from '../../../entities/ticket.ts';
import type { PreparedWorkspace } from '../../../entities/workspace-port.ts';
import { fetchConversation } from './conversation.ts';
import {
  halted,
  proceed,
  settle,
  type BaseClone,
  type Prepared,
  type RunContext,
  type Step,
} from './context.ts';
import { refreshIssue } from './issue-refresh.ts';
import { prepareFreshStart } from './prepare-fresh.ts';
import { prepareReviewRound } from './prepare-review.ts';
import { couldNotClone } from './records.ts';
import { cloneUrl, repoSlug } from './repo-address.ts';
import * as runManager from '../../run-manager.ts';

// What a claim has ready for its sessions, and the ticket as the issue reads now.
export type PreparedClaim = { prepared: Prepared; ticket: Ticket };

// One branch per issue, so a later claim or retry of the same issue publishes to the same one.
const branchName = ({ ctx }: { ctx: RunContext }): string =>
  `${FACTORY_BRANCH_PREFIX}${ctx.claim.ticket.issueNumber}`;

const lost = (): Step<PreparedClaim> => halted({ run: null });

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
  const { baseClonePath } = workspace;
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

  const protectedList = await git.readFileAtCommit({
    dir: baseClonePath,
    commit: baseCommit,
    path: PROTECTED_PATHS_FILE,
    ...ctx.limits,
  });
  const protectedPaths = parseProtectedPaths({ text: protectedList ?? '' });

  return { baseClonePath, baseCommit, defaultBranch, branch, protectedPaths };
};

type Start = Pick<Prepared, 'baseCommit' | 'startingPatch' | 'reviewedTree' | 'conversation'>;

// A first run starts from the default branch's head; a review run from the reviewed code.
const startingPoint = async ({
  ctx,
  token,
  cloned,
}: {
  ctx: RunContext;
  token: string;
  cloned: BaseClone;
}): Promise<Step<Start>> => {
  const conversation = await fetchConversation({ ctx, token });

  if (!conversation.ok) {
    return conversation;
  }

  const prepareStart = ctx.claim.run.review ? prepareReviewRound : prepareFreshStart;
  const round = await prepareStart({ ctx, token, cloned });

  return round.ok ? proceed({ ...round.value, conversation: conversation.value }) : round;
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

  const minted = await settle({ ctx, what: 'token', action: () => mintToken({ ctx }) });

  if (!minted.ok) {
    return couldNotClone({ ctx });
  }

  const token = minted.value;
  const refreshed = await refreshIssue({ ctx, token });

  if (!refreshed.ok) {
    return refreshed;
  }

  const cloned = await settle({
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

  const start = await startingPoint({ ctx, token, cloned: cloned.value });

  if (!start.ok) {
    return start;
  }

  const { checkCheckoutPath, publishPath, controlPath } = workspace;

  return proceed({
    prepared: {
      sessionCheckoutPath,
      checkCheckoutPath,
      publishPath,
      controlPath,
      ...cloned.value,
      ...start.value,
    },
    ticket: refreshed.value,
  });
};
