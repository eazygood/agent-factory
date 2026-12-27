import { z } from 'zod';

import type { GithubConversationPort } from '../../entities/github-conversation-port.ts';
import type { CallLimits } from '../../entities/run-ports.ts';
import { splitRepoSlug } from './github-repo-slug.ts';
import type { GithubRequester } from './github-request.ts';

const PAGE_SIZE = 100;
// shortcut: reads the oldest 1,000 comments of a thread; page from the end if one ever gets
// longer. Line comments are read newest first, so theirs are the newest 1,000.
const MAX_PAGES = 10;

const BodySchema = z
  .string()
  .nullish()
  .transform((body) => body ?? '');
// GitHub gives no user for a comment whose account it can no longer name.
const IssueCommentSchema = z.object({
  user: z.object({ login: z.string() }).nullable(),
  body: BodySchema,
});
const ReviewSchema = z.object({ body: BodySchema });
const LineCommentSchema = z.object({
  pull_request_review_id: z.number().nullable(),
  path: z.string(),
  line: z
    .number()
    .int()
    .nullish()
    .transform((line) => line ?? null),
  body: BodySchema,
});

export const createConversationCalls = ({
  requester,
}: {
  requester: GithubRequester;
}): GithubConversationPort => {
  const fetchPages = async <Item>({
    path,
    token,
    item,
    ...limits
  }: { path: string; token: string; item: z.ZodType<Item> } & CallLimits): Promise<Item[]> => {
    const items: Item[] = [];
    const joiner = path.includes('?') ? '&' : '?';

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const batch = await requester.sendForJson({
        method: 'GET',
        path: `${path}${joiner}per_page=${PAGE_SIZE}&page=${page}`,
        token,
        schema: z.array(item),
        ...limits,
      });

      items.push(...batch);

      if (batch.length < PAGE_SIZE) {
        break;
      }
    }

    return items;
  };

  const reviewPath = ({
    repo,
    number,
    reviewId,
  }: Record<'number' | 'reviewId', number> & {
    repo: string;
  }): string => {
    const { owner, name } = splitRepoSlug({ repo });

    return `/repos/${owner}/${name}/pulls/${number}/reviews/${reviewId}`;
  };

  return {
    fetchIssueComments: async ({ repo, number, ...input }) => {
      const { owner, name } = splitRepoSlug({ repo });
      const comments = await fetchPages({
        path: `/repos/${owner}/${name}/issues/${number}/comments`,
        item: IssueCommentSchema,
        ...input,
      });

      return comments.flatMap(({ user, body }) =>
        user === null ? [] : [{ author: user.login, body }],
      );
    },
    fetchReviewBody: async ({ token, repo, number, reviewId, ...limits }) => {
      const { body } = await requester.sendForJson({
        method: 'GET',
        path: reviewPath({ repo, number, reviewId }),
        token,
        schema: ReviewSchema,
        ...limits,
      });

      return body;
    },
    // The per-review comments endpoint returns no line, so filter the pull request's comments.
    fetchReviewLineComments: async ({ repo, number, reviewId, ...input }) => {
      const { owner, name } = splitRepoSlug({ repo });
      const comments = await fetchPages({
        // The newest review's comments must be inside the page cap.
        path: `/repos/${owner}/${name}/pulls/${number}/comments?sort=created&direction=desc`,
        item: LineCommentSchema,
        ...input,
      });

      return comments
        .reverse()
        .flatMap(({ pull_request_review_id, path, line, body }) =>
          pull_request_review_id === reviewId ? [{ path, line, body }] : [],
        );
    },
  };
};
