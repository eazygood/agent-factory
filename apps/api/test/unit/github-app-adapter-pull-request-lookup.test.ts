import { describe, expect, it } from 'vitest';

import { COMMON_HEADERS, INSTALLATION_TOKEN, setupGithubApp } from '../support/github-app-setup.ts';

const LIST_ROUTE = 'GET /repos/acme/widgets/pulls';
const BRANCH = 'factory/issue-12';
const FIND_INPUT = { token: INSTALLATION_TOKEN, repo: 'acme/widgets', branch: BRANCH };
const HTTP_FORBIDDEN = 403;
const BODY_SECRET = 'response-body-secret-detail';

const listedPullRequest = ({
  number,
  state = 'open',
  mergedAt = null,
}: {
  number: number;
  state?: string;
  mergedAt?: string | null;
}) => ({
  id: number * 10,
  number,
  state,
  merged_at: mergedAt,
  html_url: `https://github.com/acme/widgets/pull/${number}`,
});

describe('createGithubApp.findPullRequestByBranch', () => {
  it('lists the pull requests of the branch in every state with the installation token', async () => {
    const { app, calls } = setupGithubApp({ replies: { [LIST_ROUTE]: { body: [] } } });

    await app.findPullRequestByBranch(FIND_INPUT);

    const { pathname, searchParams } = new URL(calls[0]?.url ?? '');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('GET');
    expect(pathname).toBe('/repos/acme/widgets/pulls');
    expect([...searchParams]).toEqual([
      ['head', `acme:${BRANCH}`],
      ['state', 'all'],
    ]);
    expect(calls[0]?.body).toBeUndefined();
    expect(calls[0]?.headers).toMatchObject({
      ...COMMON_HEADERS,
      Authorization: `Bearer ${INSTALLATION_TOKEN}`,
    });
  });

  it('resolves with the newest pull request by number', async () => {
    const { app } = setupGithubApp({
      replies: {
        [LIST_ROUTE]: {
          body: [
            listedPullRequest({ number: 7, state: 'closed' }),
            listedPullRequest({ number: 19 }),
            listedPullRequest({ number: 12, state: 'closed' }),
          ],
        },
      },
    });

    await expect(app.findPullRequestByBranch(FIND_INPUT)).resolves.toEqual({
      number: 19,
      url: 'https://github.com/acme/widgets/pull/19',
      state: 'open',
      merged: false,
    });
  });

  it('reports a closed pull request as merged when GitHub gives it a merge time', async () => {
    const mergedAt = '2026-12-01T10:00:00Z';
    const { app } = setupGithubApp({
      replies: {
        [LIST_ROUTE]: { body: [listedPullRequest({ number: 5, state: 'closed', mergedAt })] },
      },
    });

    await expect(app.findPullRequestByBranch(FIND_INPUT)).resolves.toMatchObject({
      number: 5,
      state: 'closed',
      merged: true,
    });
  });

  it('resolves with null when the branch has no pull request', async () => {
    const { app } = setupGithubApp({ replies: { [LIST_ROUTE]: { body: [] } } });

    await expect(app.findPullRequestByBranch(FIND_INPUT)).resolves.toBeNull();
  });

  const valid = listedPullRequest({ number: 3 });

  it.each([
    ['a javascript: html_url', { ...valid, html_url: 'javascript:alert(1)' }],
    ['an http html_url', { ...valid, html_url: 'http://github.com/acme/widgets/pull/3' }],
    ['an unknown state', { ...valid, state: 'draft' }],
    ['no merge time', { ...valid, merged_at: undefined }],
  ])('rejects a list holding %s as an unexpected response', async (_name, pullRequest) => {
    const { app } = setupGithubApp({ replies: { [LIST_ROUTE]: { body: [pullRequest] } } });

    await expect(app.findPullRequestByBranch(FIND_INPUT)).rejects.toMatchObject({
      message: 'GitHub request failed: 200 GET /repos/acme/widgets/pulls (unexpected response)',
    });
  });

  it('names neither the branch nor the response body when GitHub refuses', async () => {
    const { app } = setupGithubApp({
      replies: { [LIST_ROUTE]: { status: HTTP_FORBIDDEN, body: { message: BODY_SECRET } } },
    });

    await expect(app.findPullRequestByBranch(FIND_INPUT)).rejects.toMatchObject({
      message: 'GitHub request failed: 403 GET /repos/acme/widgets/pulls',
    });
  });

  it('refuses a repository that is not owner/name before any request is made', async () => {
    const { app, calls } = setupGithubApp({ replies: {} });

    await expect(
      app.findPullRequestByBranch({ ...FIND_INPUT, repo: 'acme/widgets/extra' }),
    ).rejects.toThrow('The repository must be "owner/name"');
    expect(calls).toHaveLength(0);
  });
});
