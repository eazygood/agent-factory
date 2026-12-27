import { INT4_MAX } from '@agent-factory/contracts';
import { z } from 'zod';

import {
  FACTORY_BRANCH_PREFIX,
  PULL_REQUEST_HEAD_REF_MAX_LENGTH,
  type GithubWebhookOf,
} from '../../entities/github-webhook.ts';
import { GITHUB_SENDER_PATTERN, GithubIdSchema } from './github-names.ts';
import { withoutNul } from './without-nul.ts';

const REVIEW_STATE_MAX_LENGTH = 40;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const CHANGES_REQUESTED = 'changes_requested';
const OPEN = 'open';

// The review's text is never read here, so it cannot reach a log or the timeline.
export const PullRequestReviewSubmittedSchema = z
  .object({
    review: z.object({
      id: GithubIdSchema,
      state: withoutNul.max(REVIEW_STATE_MAX_LENGTH),
      commit_id: z.string().regex(COMMIT_PATTERN),
    }),
    pull_request: z.object({
      number: GithubIdSchema.max(INT4_MAX),
      state: withoutNul.max(REVIEW_STATE_MAX_LENGTH),
      head: z.object({ ref: withoutNul.max(PULL_REQUEST_HEAD_REF_MAX_LENGTH) }),
    }),
    repository: z.object({ id: GithubIdSchema }),
    sender: z.object({
      login: z
        .string()
        .regex(GITHUB_SENDER_PATTERN)
        .transform((login) => login.toLowerCase()),
    }),
  })
  .transform(
    ({
      review,
      pull_request,
      repository,
      sender,
    }): GithubWebhookOf<'pull_request_review'> | GithubWebhookOf<'ignored'> => {
      const { number, head, state } = pull_request;

      // A review on a closed pull request would queue a run that can only be refused.
      const wanted =
        review.state === CHANGES_REQUESTED &&
        state === OPEN &&
        head.ref.startsWith(FACTORY_BRANCH_PREFIX);

      if (!wanted) {
        return { kind: 'ignored' };
      }

      return {
        kind: 'pull_request_review',
        repoGithubId: repository.id,
        number,
        headRef: head.ref,
        sender: sender.login,
        review: { id: review.id, commit: review.commit_id },
      };
    },
  ) satisfies z.ZodType<GithubWebhookOf<'pull_request_review'> | GithubWebhookOf<'ignored'>>;
