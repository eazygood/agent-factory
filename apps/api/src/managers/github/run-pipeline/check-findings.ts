import { withTransaction } from '../../../adapters/postgres-adapter.ts';
import {
  CHECK_FINDINGS_MAX_LENGTH,
  FINDINGS_COMMENT_LEAD,
  FINDINGS_TRUNCATED_NOTE,
  NO_EXPLANATION_TEXT,
} from '../../../entities/check-fix.ts';
import type { AgentOutcome } from '../../../entities/coding-agent.ts';
import type { Run } from '../../../entities/run.ts';
import { halted, settle, type RunContext, type Step } from './context.ts';
import { mintToken } from './prepare.ts';
import { CLAIMED_STAGE, eventOf, leaseOf } from './records.ts';
import { endRun } from './records.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { repoSlug } from './repo-address.ts';
import { FACTORY_BRANCH_PREFIX } from '../../../entities/github-webhook.ts';
import * as runManager from '../../run-manager.ts';
import * as timelineManager from '../../timeline-manager.ts';

// Fixed text: the explanation itself is the agent's and never goes on the timeline.
const NOTHING_CHANGED_MESSAGE = 'The agent looked at the failed checks and changed nothing';

const cappedFindings = ({ ctx, text }: { ctx: RunContext; text: string | null | undefined }) => {
  const redacted = ctx.runLog.redact((text ?? '').trim());

  if (redacted === '') {
    return NO_EXPLANATION_TEXT;
  }

  return redacted.length > CHECK_FINDINGS_MAX_LENGTH
    ? `${redacted.slice(0, CHECK_FINDINGS_MAX_LENGTH)}${FINDINGS_TRUNCATED_NOTE}`
    : redacted;
};

// Stored after every clean session of a check fix run, so the last one's words are kept. A false
// is a lost lease.
export const recordFindings = async ({
  ctx,
  outcome,
}: {
  ctx: RunContext;
  outcome: AgentOutcome;
}): Promise<boolean> => {
  const findings = cappedFindings({ ctx, text: outcome.explanation });

  return (
    (await runManager.recordCheckFindings({ ...leaseOf({ ctx, db: ctx.db }), findings })) !== null
  );
};

// A comment that cannot be posted must not undo a fix that is already pushed.
export const commentFindings = async ({
  ctx,
  token,
  number,
}: {
  ctx: RunContext;
  token: string;
  number: number;
}): Promise<void> => {
  const run = await runManager.findOne({ db: ctx.db, runId: ctx.claim.run.id });
  const findings = run?.checkFindings ?? NO_EXPLANATION_TEXT;

  await settle({
    ctx,
    what: 'findings comment',
    action: () =>
      ctx.ports.github.commentOnPullRequest({
        token,
        repo: repoSlug({ ctx }),
        number,
        body: `${FINDINGS_COMMENT_LEAD}\n\n${findings}`,
        ...ctx.limits,
      }),
  });
};

const succeedUnchanged = ({
  ctx,
  pullRequest,
}: {
  ctx: RunContext;
  pullRequest: { number: number; url: string };
}): Promise<Run | null> =>
  withTransaction({
    db: ctx.db,
    callback: async (trx) => {
      const lease = leaseOf({ ctx, db: trx });

      if (!(await runManager.recordPullRequest({ ...lease, ...pullRequest }))) {
        return null;
      }

      const run = await runManager.finishFenced({ ...lease, status: 'succeeded' });

      if (!run) {
        return null;
      }

      // Back to review, where it was: nothing was pushed and the pull request is as it was.
      await timelineManager.recordEvent({
        db: trx,
        event: eventOf({
          ctx,
          type: 'run_finished',
          message: NOTHING_CHANGED_MESSAGE,
          simulated: false,
          payload: null,
        }),
        stage: 'review',
        onlyFromStage: CLAIMED_STAGE,
      });

      return run;
    },
  });

// The end of a check fix run whose one session decided nothing should change: the explanation goes
// to the pull request, nothing is pushed and the ticket returns to Review. Not a failure.
export const finishUnchanged = async ({ ctx }: { ctx: RunContext }): Promise<Step<never>> => {
  const minted = await settle({ ctx, what: 'token', action: () => mintToken({ ctx }) });
  const found = minted.ok
    ? await settle({
        ctx,
        what: 'pull request lookup',
        action: () =>
          ctx.ports.github.findPullRequestByBranch({
            token: minted.value,
            repo: repoSlug({ ctx }),
            branch: `${FACTORY_BRANCH_PREFIX}${ctx.claim.ticket.issueNumber}`,
            ...ctx.limits,
          }),
      })
    : null;

  if (!minted.ok || !found?.ok || found.value?.state !== 'open') {
    return endRun({ ctx, message: RUN_FAILURES.publishFailed });
  }

  await commentFindings({ ctx, token: minted.value, number: found.value.number });

  return halted({ run: await succeedUnchanged({ ctx, pullRequest: found.value }) });
};
