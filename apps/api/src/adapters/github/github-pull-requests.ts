import { z } from 'zod';

import type { GithubPort } from '../../entities/run-ports.ts';
import { splitRepoSlug } from './github-repo-slug.ts';
import { discardBody } from './github-request.ts';
import type { GithubRequester } from './github-request.ts';

// https only, as the board's contract requires: one odd stored URL would fail every card.
const PullRequestUrlSchema = z.url({ protocol: /^https$/ });
const OpenedPullRequestSchema = z.object({
  number: z.number().int(),
  html_url: PullRequestUrlSchema,
});
// The list endpoint has no `merged` flag, only the time of the merge.
const ListedPullRequestSchema = z.object({
  number: z.number().int(),
  html_url: PullRequestUrlSchema,
  state: z.enum(['open', 'closed']),
  merged_at: z.string().nullable(),
});
const ListedPullRequestsSchema = z.array(ListedPullRequestSchema);
// `mergeable` is null while GitHub computes it, and false only for a conflict; a failing check or
// a missing review does not change it.
const PullRequestMergeabilitySchema = z.object({
  state: z.enum(['open', 'closed']),
  mergeable: z.boolean().nullable(),
});

type PullRequestCalls = Pick<
  GithubPort,
  | 'openPullRequest'
  | 'requestReview'
  | 'findPullRequestByBranch'
  | 'fetchPullRequestMergeStatus'
  | 'updatePullRequest'
>;

export const createPullRequestCalls = ({
  requester,
}: {
  requester: GithubRequester;
}): PullRequestCalls => ({
  openPullRequest: async ({ token, repo, head, base, title, body, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const pullRequest = await requester.sendForJson({
      method: 'POST',
      path: `/repos/${owner}/${name}/pulls`,
      token,
      body: { title, head, base, body },
      schema: OpenedPullRequestSchema,
      ...limits,
    });

    return { number: pullRequest.number, url: pullRequest.html_url };
  },
  requestReview: async ({ token, repo, number, reviewer, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const response = await requester.send({
      method: 'POST',
      path: `/repos/${owner}/${name}/pulls/${number}/requested_reviewers`,
      token,
      body: { reviewers: [reviewer] },
      ...limits,
    });

    await discardBody({ response });
  },
  findPullRequestByBranch: async ({ token, repo, branch, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const query = new URLSearchParams({ head: `${owner}:${branch}`, state: 'all' });
    const listed = await requester.sendForJson({
      method: 'GET',
      path: `/repos/${owner}/${name}/pulls?${query.toString()}`,
      token,
      schema: ListedPullRequestsSchema,
      ...limits,
    });
    const [newest] = listed.toSorted((first, second) => second.number - first.number);

    if (newest === undefined) {
      return null;
    }

    return {
      number: newest.number,
      url: newest.html_url,
      state: newest.state,
      merged: newest.merged_at !== null,
    };
  },
  fetchPullRequestMergeStatus: async ({ token, repo, number, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const { state, mergeable } = await requester.sendForJson({
      method: 'GET',
      path: `/repos/${owner}/${name}/pulls/${number}`,
      token,
      schema: PullRequestMergeabilitySchema,
      ...limits,
    });

    if (state === 'closed') {
      return 'closed';
    }

    if (mergeable === null) {
      return 'unknown';
    }

    return mergeable ? 'mergeable' : 'conflicting';
  },
  updatePullRequest: async ({ token, repo, number, body, reopen, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const response = await requester.send({
      method: 'PATCH',
      path: `/repos/${owner}/${name}/pulls/${number}`,
      token,
      body: reopen ? { body, state: 'open' } : { body },
      ...limits,
    });

    await discardBody({ response });
  },
});
