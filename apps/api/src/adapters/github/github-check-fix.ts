import { z } from 'zod';

import { FAILED_CHECK_LOG_TAIL_CHARACTERS, MAX_FAILED_CHECKS } from '../../entities/check-fix.ts';
import type { GithubPort } from '../../entities/run-ports.ts';
import { GithubRequestError } from '../../errors/github-request-error.ts';
import { splitRepoSlug } from './github-repo-slug.ts';
import { discardBody } from './github-request.ts';
import type { GithubRequester } from './github-request.ts';

const CHECK_RUNS_PER_PAGE = 100;
// A log is read as a stream and only its end is kept, so a huge one cannot grow the worker.
const TAIL_TRIM_FACTOR = 2;
const PullRequestHeadSchema = z.object({
  head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/i) }),
});
// For a GitHub Actions job the check run's id is the job's id.
const CheckRunsSchema = z.object({
  check_runs: z.array(
    z.object({ id: z.number().int(), name: z.string(), conclusion: z.string().nullable() }),
  ),
});

const readTail = async ({ response }: { response: Response }): Promise<string> => {
  if (!response.body) {
    return '';
  }

  const decoder = new TextDecoder();
  let kept = '';

  for await (const chunk of response.body) {
    kept += decoder.decode(chunk, { stream: true });

    if (kept.length > FAILED_CHECK_LOG_TAIL_CHARACTERS * TAIL_TRIM_FACTOR) {
      kept = kept.slice(-FAILED_CHECK_LOG_TAIL_CHARACTERS);
    }
  }

  return kept.slice(-FAILED_CHECK_LOG_TAIL_CHARACTERS);
};

export const createCheckFixCalls = ({
  requester,
}: {
  requester: GithubRequester;
}): Pick<GithubPort, 'fetchFailedChecks' | 'commentOnPullRequest'> => ({
  fetchFailedChecks: async ({ token, repo, number, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const { head } = await requester.sendForJson({
      method: 'GET',
      path: `/repos/${owner}/${name}/pulls/${number}`,
      token,
      schema: PullRequestHeadSchema,
      ...limits,
    });
    const { check_runs: runs } = await requester.sendForJson({
      method: 'GET',
      path: `/repos/${owner}/${name}/commits/${head.sha}/check-runs?per_page=${CHECK_RUNS_PER_PAGE}`,
      token,
      schema: CheckRunsSchema,
      ...limits,
    });
    const failed = runs
      .filter(({ conclusion }) => conclusion !== null && conclusion !== 'success')
      .slice(0, MAX_FAILED_CHECKS);
    const checks = [];

    for (const { id, name: checkName } of failed) {
      // A check that is not an Actions job has no log to read; its name still says what failed.
      let logTail = '';

      try {
        const response = await requester.send({
          method: 'GET',
          path: `/repos/${owner}/${name}/actions/jobs/${id}/logs`,
          token,
          ...limits,
        });

        logTail = await readTail({ response });
      } catch (error: unknown) {
        if (!(error instanceof GithubRequestError)) {
          throw error;
        }
      }

      checks.push({ name: checkName, logTail });
    }

    return checks;
  },
  commentOnPullRequest: async ({ token, repo, number, body, ...limits }) => {
    const { owner, name } = splitRepoSlug({ repo });
    const response = await requester.send({
      method: 'POST',
      path: `/repos/${owner}/${name}/issues/${number}/comments`,
      token,
      body: { body },
      ...limits,
    });

    await discardBody({ response });
  },
});
