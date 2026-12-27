import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { proceed, settle, type Step } from './context.ts';
import { couldNotClone, endRun } from './records.ts';
import { repoSlug } from './repo-address.ts';
import type { RoundInput, RoundStart } from './round-start.ts';
import * as runManager from '../../run-manager.ts';

// Publishing builds only on commits the factory pushed, so any other tip is refused now, before a
// session is paid for. A fresh run also commits the default branch's tree, so on an
// open pull request whose tip a review or conflict round pushed it would drop changes. A reopen
// reaches no webhook: ask GitHub.
const refusalOf = async ({ ctx, token, cloned }: RoundInput): Promise<string | null> => {
  const { baseClonePath: dir, branch } = cloned;
  const tip = await ctx.ports.git.fetchRemoteBranch({ dir, branch, token, ...ctx.limits });

  if (tip === null) {
    return null;
  }

  const ticket = { db: ctx.db, ticketId: ctx.claim.ticket.id };

  // Read after the fetch: a commit is recorded before it is pushed.
  if (!(await runManager.findPushedCommitsForTicket(ticket)).includes(tip)) {
    return RUN_FAILURES.foreignCommits;
  }

  if (!(await runManager.findPushedCommitsForRounds(ticket)).includes(tip)) {
    return null;
  }

  const repo = repoSlug({ ctx });
  const found = await ctx.ports.github.findPullRequestByBranch({
    token,
    repo,
    branch,
    ...ctx.limits,
  });

  return found?.state === 'open' ? RUN_FAILURES.reviewRoundOnBranch : null;
};

export const prepareFreshStart = async (input: RoundInput): Promise<Step<RoundStart>> => {
  const { ctx, cloned } = input;
  const checked = await settle({ ctx, what: 'branch check', action: () => refusalOf(input) });

  if (!checked.ok) {
    return couldNotClone({ ctx });
  }

  return checked.value === null
    ? proceed({
        baseCommit: cloned.baseCommit,
        startingPatch: null,
        reviewedTree: null,
        merge: null,
      })
    : endRun({ ctx, message: checked.value });
};
