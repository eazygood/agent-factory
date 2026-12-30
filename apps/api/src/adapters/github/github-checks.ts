import { z } from 'zod';

import type { GithubPort } from '../../entities/run-ports.ts';
import { splitRepoSlug } from './github-repo-slug.ts';
import type { GithubRequester } from './github-request.ts';

const CHECK_RUNS_PER_PAGE = 100;
const PullRequestHeadSchema = z.object({
  state: z.enum(['open', 'closed']),
  head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/i) }),
});
// Only the status and conclusion are read: a check's name and output are GitHub's text.
const CheckRunsSchema = z.object({
  total_count: z.number().int(),
  check_runs: z.array(z.object({ status: z.string(), conclusion: z.string().nullable() })),
});

export const createChecksCalls = ({
  requester,
}: {
  requester: GithubRequester;
}): Pick<GithubPort, 'fetchPullRequestChecks'> => ({
  fetchPullRequestChecks: async ({ token, repo, number, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const { state, head } = await requester.sendForJson({
      method: 'GET',
      path: `/repos/${owner}/${name}/pulls/${number}`,
      token,
      schema: PullRequestHeadSchema,
      ...limits,
    });

    if (state === 'closed') {
      return 'closed';
    }

    const { total_count: total, check_runs: runs } = await requester.sendForJson({
      method: 'GET',
      path: `/repos/${owner}/${name}/commits/${head.sha}/check-runs?per_page=${CHECK_RUNS_PER_PAGE}`,
      token,
      schema: CheckRunsSchema,
      ...limits,
    });

    // More runs than one page holds: the rest are unseen, so there is no answer yet.
    if (runs.length === 0 || runs.length < total) {
      return 'pending';
    }

    if (runs.some(({ status }) => status !== 'completed')) {
      return 'pending';
    }

    return runs.some(({ conclusion }) => conclusion !== 'success') ? 'failed' : 'passed';
  },
});
