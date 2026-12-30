import { FACTORY_BRANCH_PREFIX } from '../../../entities/github-webhook.ts';
import { CONVERSATION_SOURCE_MAX_LENGTH } from '../../../entities/run-constants.ts';
import {
  type ConversationComment,
  type RunConversation,
} from '../../../entities/run-conversation.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { RunReview } from '../../../entities/run.ts';
import { proceed, settle, type RunContext, type Step } from './context.ts';
import { failedChecksOf } from './conversation-check-fix.ts';
import { couldNotClone, endRun } from './records.ts';
import { repoSlug } from './repo-address.ts';

// The repository may be public, so only what an allowed sender wrote reaches the agent.
const fromAllowed = ({
  ctx,
  comments,
}: {
  ctx: RunContext;
  comments: ConversationComment[];
}): ConversationComment[] => {
  const allowed = new Set(ctx.repo.allowedSenders.map((sender) => sender.toLowerCase()));

  return comments.filter(({ author }) => allowed.has(author.toLowerCase()));
};

const commentsOn = async ({
  ctx,
  token,
  number,
}: {
  ctx: RunContext;
  token: string;
  number: number;
}): Promise<ConversationComment[]> => {
  const comments = await ctx.ports.github.fetchIssueComments({
    token,
    repo: repoSlug({ ctx }),
    number,
    ...ctx.limits,
  });

  return fromAllowed({ ctx, comments });
};

// Null when the branch has no pull request. The line comments belong to the review, whose sender
// was checked when the run was queued.
const reviewOf = async ({
  ctx,
  token,
  review,
}: {
  ctx: RunContext;
  token: string;
  review: RunReview;
}): Promise<RunConversation['review']> => {
  const repo = repoSlug({ ctx });
  const pullRequest = await ctx.ports.github.findPullRequestByBranch({
    token,
    repo,
    branch: `${FACTORY_BRANCH_PREFIX}${ctx.claim.ticket.issueNumber}`,
    ...ctx.limits,
  });

  if (!pullRequest) {
    return null;
  }

  const target = { token, repo, number: pullRequest.number, reviewId: review.id, ...ctx.limits };

  return {
    body: await ctx.ports.github.fetchReviewBody(target),
    lineComments: await ctx.ports.github.fetchReviewLineComments(target),
    pullRequestComments: await commentsOn({ ctx, token, number: pullRequest.number }),
  };
};

// A request dropped to fit would be silently ignored, so a review that does not fit ends the run.
const isTooLong = ({ review }: RunConversation): boolean => {
  const texts = review ? [review.body, ...review.lineComments.map(({ body }) => body)] : [];

  return texts.join('').length > CONVERSATION_SOURCE_MAX_LENGTH;
};

export const fetchConversation = async ({
  ctx,
  token,
}: {
  ctx: RunContext;
  token: string;
}): Promise<Step<RunConversation>> => {
  const { review } = ctx.claim.run;
  const fetched = await settle({
    ctx,
    what: 'conversation fetch',
    action: async (): Promise<RunConversation> => ({
      issueComments: await commentsOn({ ctx, token, number: ctx.claim.ticket.issueNumber }),
      review: review ? await reviewOf({ ctx, token, review }) : null,
      mergeConflictPaths: null,
      failedChecks: ctx.claim.run.fixesChecks ? await failedChecksOf({ ctx, token }) : null,
    }),
  });

  if (!fetched.ok) {
    return couldNotClone({ ctx });
  }

  if (ctx.claim.run.fixesChecks && !fetched.value.failedChecks) {
    return endRun({ ctx, message: RUN_FAILURES.reviewPullRequestClosed });
  }

  if (review && !fetched.value.review) {
    return endRun({ ctx, message: RUN_FAILURES.reviewPullRequestClosed });
  }

  return isTooLong(fetched.value)
    ? endRun({ ctx, message: RUN_FAILURES.reviewTooLong })
    : proceed(fetched.value);
};
