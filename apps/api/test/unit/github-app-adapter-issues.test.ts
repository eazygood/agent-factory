import { describe, expect, it } from 'vitest';

import { COMMON_HEADERS, INSTALLATION_TOKEN, setupGithubApp } from '../support/github-app-setup.ts';

const ISSUE_ROUTE = 'GET /repos/acme/widgets/issues/12';
const HTTP_NOT_FOUND = 404;
const BODY_SECRET = 'response-body-secret-detail';

const issueReply = ({ extra = {} }: { extra?: Record<string, unknown> } = {}) => ({
  id: 99,
  number: 12,
  title: 'Cap the map limit',
  body: 'It should stop at ten.',
  state: 'open',
  labels: [{ name: 'factory' }],
  ...extra,
});

describe('createGithubApp.fetchIssue', () => {
  it('reads the issue with the installation token and keeps the title, body and state', async () => {
    const { app, calls } = setupGithubApp({ replies: { [ISSUE_ROUTE]: { body: issueReply() } } });

    await expect(
      app.fetchIssue({ token: INSTALLATION_TOKEN, repo: 'acme/widgets', number: 12 }),
    ).resolves.toEqual({
      title: 'Cap the map limit',
      body: 'It should stop at ten.',
      state: 'open',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.url).toBe('https://api.github.com/repos/acme/widgets/issues/12');
    expect(calls[0]?.body).toBeUndefined();
    expect(calls[0]?.headers).toMatchObject({
      ...COMMON_HEADERS,
      Authorization: `Bearer ${INSTALLATION_TOKEN}`,
    });
  });

  it('keeps a closed issue with no description', async () => {
    const { app } = setupGithubApp({
      replies: { [ISSUE_ROUTE]: { body: issueReply({ extra: { body: null, state: 'closed' } }) } },
    });

    await expect(
      app.fetchIssue({ token: INSTALLATION_TOKEN, repo: 'acme/widgets', number: 12 }),
    ).resolves.toEqual({ title: 'Cap the map limit', body: null, state: 'closed' });
  });

  it.each([
    [
      'a pull request',
      { pull_request: { url: 'https://api.github.com/repos/acme/widgets/pulls/12' } },
    ],
    ['an unknown state', { state: 'draft' }],
    ['a missing title', { title: undefined }],
    ['a body that is not text', { body: 5 }],
  ])('rejects %s as an unexpected response', async (_name, extra) => {
    const { app } = setupGithubApp({
      replies: {
        [ISSUE_ROUTE]: { body: issueReply({ extra: { ...extra, secret: BODY_SECRET } }) },
      },
    });

    await expect(
      app.fetchIssue({ token: INSTALLATION_TOKEN, repo: 'acme/widgets', number: 12 }),
    ).rejects.toMatchObject({
      message: 'GitHub request failed: 200 GET /repos/acme/widgets/issues/12 (unexpected response)',
    });
  });

  it('turns a 404 into an error that names the status and the path only', async () => {
    const { app } = setupGithubApp({
      replies: { [ISSUE_ROUTE]: { status: HTTP_NOT_FOUND, body: { message: BODY_SECRET } } },
    });

    await expect(
      app.fetchIssue({ token: INSTALLATION_TOKEN, repo: 'acme/widgets', number: 12 }),
    ).rejects.toMatchObject({
      message: 'GitHub request failed: 404 GET /repos/acme/widgets/issues/12',
    });
  });

  it('refuses a repository that is not owner/name before any request is made', async () => {
    const { app, calls } = setupGithubApp({ replies: {} });

    await expect(
      app.fetchIssue({ token: INSTALLATION_TOKEN, repo: 'acme/widgets/extra', number: 12 }),
    ).rejects.toThrow('The repository must be "owner/name"');
    expect(calls).toHaveLength(0);
  });
});
