import { describe, expect, it } from 'vitest';

import { COMMON_HEADERS, INSTALLATION_TOKEN, setupGithubApp } from '../support/github-app-setup.ts';

const PULL_ROUTE = 'GET /repos/acme/widgets/pulls/7';
const FETCH_INPUT = { token: INSTALLATION_TOKEN, repo: 'acme/widgets', number: 7 };

const pullRequest = ({
  state = 'open',
  mergeable,
}: {
  state?: string;
  mergeable?: boolean | null;
}) => ({ number: 7, state, mergeable, mergeable_state: 'unused' });

describe('createGithubApp.fetchPullRequestMergeStatus', () => {
  it('reads the pull request itself with the installation token', async () => {
    const { app, calls } = setupGithubApp({
      replies: { [PULL_ROUTE]: { body: pullRequest({ mergeable: true }) } },
    });

    await app.fetchPullRequestMergeStatus(FETCH_INPUT);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('GET');
    expect(new URL(calls[0]?.url ?? '').pathname).toBe('/repos/acme/widgets/pulls/7');
    expect(calls[0]?.body).toBeUndefined();
    expect(calls[0]?.headers).toMatchObject({
      ...COMMON_HEADERS,
      Authorization: `Bearer ${INSTALLATION_TOKEN}`,
    });
  });

  it.each([
    ['conflicts with the default branch', false, 'conflicting'],
    ['merges cleanly', true, 'mergeable'],
    ['has not been computed by GitHub yet', null, 'unknown'],
  ] as const)('reports an open pull request that %s', async (_name, mergeable, expected) => {
    const { app } = setupGithubApp({
      replies: { [PULL_ROUTE]: { body: pullRequest({ mergeable }) } },
    });

    await expect(app.fetchPullRequestMergeStatus(FETCH_INPUT)).resolves.toBe(expected);
  });

  it.each([false, true, null])(
    'reports a closed pull request as closed whatever it says about merging (%s)',
    async (mergeable) => {
      const { app } = setupGithubApp({
        replies: { [PULL_ROUTE]: { body: pullRequest({ state: 'closed', mergeable }) } },
      });

      await expect(app.fetchPullRequestMergeStatus(FETCH_INPUT)).resolves.toBe('closed');
    },
  );

  it.each([
    ['no mergeable field', pullRequest({})],
    ['an unknown state', pullRequest({ state: 'draft', mergeable: true })],
    ['a mergeable that is not a boolean', pullRequest({ mergeable: 'maybe' as never })],
  ])('rejects a response with %s as unexpected', async (_name, body) => {
    const { app } = setupGithubApp({ replies: { [PULL_ROUTE]: { body } } });

    await expect(app.fetchPullRequestMergeStatus(FETCH_INPUT)).rejects.toMatchObject({
      message: 'GitHub request failed: 200 GET /repos/acme/widgets/pulls/7 (unexpected response)',
    });
  });
});
