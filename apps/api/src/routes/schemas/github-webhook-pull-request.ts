import { INT4_MAX } from '@agent-factory/contracts';
import { z } from 'zod';

import {
  FACTORY_BRANCH_PREFIX,
  PULL_REQUEST_HEAD_REF_MAX_LENGTH,
  type GithubWebhookOf,
} from '../../entities/github-webhook.ts';
import { CommitSchema, GithubIdSchema } from './github-names.ts';
import { withoutNul } from './without-nul.ts';

const PullRequestSchema = z.object({
  number: GithubIdSchema.max(INT4_MAX),
  merged: z.boolean(),
  head: z.object({
    ref: withoutNul.max(PULL_REQUEST_HEAD_REF_MAX_LENGTH),
    sha: CommitSchema,
  }),
});

// A pull request from any other branch is not ours: it is ignored, never an error.
export const PullRequestClosedSchema = z
  .object({
    pull_request: PullRequestSchema,
    repository: z.object({ id: GithubIdSchema }),
  })
  .transform(
    ({
      pull_request,
      repository,
    }): GithubWebhookOf<'pull_request_closed'> | GithubWebhookOf<'ignored'> => {
      const { number, merged, head } = pull_request;

      if (!head.ref.startsWith(FACTORY_BRANCH_PREFIX)) {
        return { kind: 'ignored' };
      }

      return {
        kind: 'pull_request_closed',
        repoGithubId: repository.id,
        number,
        merged,
        headRef: head.ref,
        headCommit: head.sha,
      };
    },
  ) satisfies z.ZodType<GithubWebhookOf<'pull_request_closed'> | GithubWebhookOf<'ignored'>>;
