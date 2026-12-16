import { describe, expect, it } from 'vitest';

import {
  COMMON_HEADERS,
  HTTP_CREATED,
  INSTALLATION_TOKEN,
  setupGithubApp,
} from '../support/github-app-setup.ts';

describe('createGithubApp pull requests', () => {
  it('opens a pull request with the installation token and returns its number and url', async () => {
    const { app, calls } = setupGithubApp({
      replies: {
        'POST /repos/acme/widgets/pulls': {
          status: HTTP_CREATED,
          body: { number: 17, html_url: 'https://github.com/acme/widgets/pull/17', id: 1 },
        },
      },
    });

    const result = await app.openPullRequest({
      token: INSTALLATION_TOKEN,
      repo: 'acme/widgets',
      head: 'factory/AF-9',
      base: 'main',
      title: 'AF-9: a change',
      body: 'Closes #4',
    });

    expect(result).toEqual({ number: 17, url: 'https://github.com/acme/widgets/pull/17' });
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe('https://api.github.com/repos/acme/widgets/pulls');
    expect(calls[0]?.headers).toMatchObject({
      ...COMMON_HEADERS,
      Authorization: `Bearer ${INSTALLATION_TOKEN}`,
    });
    expect(calls[0]?.body).toEqual({
      title: 'AF-9: a change',
      head: 'factory/AF-9',
      base: 'main',
      body: 'Closes #4',
    });
  });

  // The board's contract wants an https URL, so one odd stored URL would fail every card.
  it.each(['javascript:alert(1)', 'http://github.com/acme/widgets/pull/17', 'not a url'])(
    'refuses a pull request whose html_url is %j',
    async (htmlUrl) => {
      const { app } = setupGithubApp({
        replies: {
          'POST /repos/acme/widgets/pulls': {
            status: HTTP_CREATED,
            body: { number: 17, html_url: htmlUrl },
          },
        },
      });

      await expect(
        app.openPullRequest({
          token: INSTALLATION_TOKEN,
          repo: 'acme/widgets',
          head: 'factory/AF-9',
          base: 'main',
          title: 'AF-9: a change',
          body: 'Closes #4',
        }),
      ).rejects.toThrow();
    },
  );

  it('requests a review with the installation token', async () => {
    const { app, calls } = setupGithubApp({
      replies: {
        'POST /repos/acme/widgets/pulls/17/requested_reviewers': {
          status: HTTP_CREATED,
          body: { number: 17 },
        },
      },
    });

    await expect(
      app.requestReview({
        token: INSTALLATION_TOKEN,
        repo: 'acme/widgets',
        number: 17,
        reviewer: 'octocat',
      }),
    ).resolves.toBeUndefined();

    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers).toMatchObject({
      ...COMMON_HEADERS,
      Authorization: `Bearer ${INSTALLATION_TOKEN}`,
    });
    expect(calls[0]?.body).toEqual({ reviewers: ['octocat'] });
  });
});

describe('createGithubApp.updatePullRequest', () => {
  const route = 'PATCH /repos/acme/widgets/pulls/42';
  const input = {
    token: INSTALLATION_TOKEN,
    repo: 'acme/widgets',
    number: 42,
    body: 'Closes #12, second attempt',
    reopen: false,
  };

  it('patches only the body of the pull request', async () => {
    const { app, calls } = setupGithubApp({ replies: { [route]: { body: { number: 42 } } } });

    await expect(app.updatePullRequest(input)).resolves.toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('PATCH');
    expect(calls[0]?.url).toBe('https://api.github.com/repos/acme/widgets/pulls/42');
    expect(calls[0]?.headers).toMatchObject({
      ...COMMON_HEADERS,
      Authorization: `Bearer ${INSTALLATION_TOKEN}`,
    });
    expect(calls[0]?.body).toEqual({ body: 'Closes #12, second attempt' });
  });

  it('also sets the state to open when it reopens the pull request', async () => {
    const { app, calls } = setupGithubApp({ replies: { [route]: { body: { number: 42 } } } });

    await app.updatePullRequest({ ...input, reopen: true });

    expect(calls[0]?.body).toEqual({ body: 'Closes #12, second attempt', state: 'open' });
  });

  it('refuses a repository that is not owner/name before any request is made', async () => {
    const { app, calls } = setupGithubApp({ replies: {} });

    await expect(app.updatePullRequest({ ...input, repo: '../acme/widgets' })).rejects.toThrow(
      'The repository must be "owner/name"',
    );
    expect(calls).toHaveLength(0);
  });
});
