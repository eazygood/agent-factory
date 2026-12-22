import { afterEach, describe, expect, it, vi } from 'vitest';

import { decodeJwt } from '../support/github-app-keys.ts';
import type { FakeReply } from '../support/fake-github.ts';
import {
  APP_ID,
  BODY_SECRET,
  bearerToken,
  HTTP_CREATED,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_UNPROCESSABLE,
  INSTALLATION_TOKEN,
  ISSUE_NUMBER,
  REPO,
  setupGithubIssuesApp as setup,
  setupGithubIssuesAppWithFetch as setupWithFetch,
} from '../support/github-issues-setup.ts';

const INSTALLATION_ID = 424242;
const ISSUE_URL = 'https://github.com/acme/widgets/issues/42';
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

const ISSUES_ROUTE = 'POST /repos/acme/widgets/issues';
const MINT_ROUTE = `POST /app/installations/${INSTALLATION_ID}/access_tokens`;
const CREATED_ISSUE: FakeReply = {
  status: HTTP_CREATED,
  body: { number: ISSUE_NUMBER, html_url: ISSUE_URL, title: BODY_SECRET },
};
const issueInput = { token: INSTALLATION_TOKEN, repo: REPO, title: 'A title', body: 'A body' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createGithubIssuesApp.mintIssuesToken', () => {
  it('mints a token for one repo with issues write only, signed with the app JWT', async () => {
    const { app, calls } = setup({
      replies: { [MINT_ROUTE]: { status: HTTP_CREATED, body: { token: INSTALLATION_TOKEN } } },
    });

    const token = await app.mintIssuesToken({ installationId: INSTALLATION_ID, repo: REPO });

    expect(token).toBe(INSTALLATION_TOKEN);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({
      repositories: ['widgets'],
      permissions: { issues: 'write' },
    });

    const { signatureValid, payload } = decodeJwt({
      jwt: bearerToken({ authorization: calls[0]?.headers.Authorization }),
    });

    expect(signatureValid).toBe(true);
    expect(payload.iss).toBe(APP_ID);
  });
});

describe('createGithubIssuesApp.appSlug', () => {
  it('reads /app with the app JWT', async () => {
    const { app, calls } = setup({ replies: { 'GET /app': { body: { slug: 'agent-factory' } } } });

    await expect(app.appSlug()).resolves.toBe('agent-factory');
    expect(calls).toHaveLength(1);

    const { signatureValid } = decodeJwt({
      jwt: bearerToken({ authorization: calls[0]?.headers.Authorization }),
    });

    expect(signatureValid).toBe(true);
  });
});

describe('createGithubIssuesApp.createIssue', () => {
  it('posts the title and body with the installation token and returns number and url', async () => {
    const { app, calls } = setup({ replies: { [ISSUES_ROUTE]: CREATED_ISSUE } });

    const outcome = await app.createIssue(issueInput);

    expect(outcome).toEqual({ outcome: 'done', number: ISSUE_NUMBER, url: ISSUE_URL });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ title: 'A title', body: 'A body' });
    expect(calls[0]?.headers.Authorization).toBe(`Bearer ${INSTALLATION_TOKEN}`);
  });

  it.each([HTTP_FORBIDDEN, HTTP_NOT_FOUND, HTTP_UNPROCESSABLE])(
    'answers refused for a %i, without the response body',
    async (status) => {
      const { app } = setup({
        replies: { [ISSUES_ROUTE]: { status, body: { message: BODY_SECRET } } },
      });

      const outcome = await app.createIssue(issueInput);

      expect(outcome).toEqual({ outcome: 'refused' });
      expect(JSON.stringify(outcome)).not.toContain(BODY_SECRET);
    },
  );

  it('answers unknown for a 503', async () => {
    const { app } = setup({
      replies: { [ISSUES_ROUTE]: { status: HTTP_SERVICE_UNAVAILABLE, body: {} } },
    });

    await expect(app.createIssue(issueInput)).resolves.toEqual({ outcome: 'unknown' });
  });

  it('answers unknown for a timeout', async () => {
    const timedOut = AbortSignal.abort(new DOMException('timed out', 'TimeoutError'));

    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timedOut);

    const { app } = setup({ replies: { [ISSUES_ROUTE]: CREATED_ISSUE } });

    await expect(app.createIssue(issueInput)).resolves.toEqual({ outcome: 'unknown' });
  });

  it('answers unknown for a network error', async () => {
    const app = setupWithFetch({ fetch: () => Promise.reject(new TypeError('fetch failed')) });

    await expect(app.createIssue(issueInput)).resolves.toEqual({ outcome: 'unknown' });
  });

  it.each([
    { name: 'is not JSON', reply: { status: HTTP_CREATED, text: `not json ${BODY_SECRET}` } },
    {
      name: 'has no url',
      reply: { status: HTTP_CREATED, body: { number: ISSUE_NUMBER } },
    },
    {
      name: 'has a url that is not https',
      reply: { status: HTTP_CREATED, body: { number: ISSUE_NUMBER, html_url: 'http://x.test/1' } },
    },
  ])('answers unknown for a 201 whose body $name', async ({ reply }) => {
    const { app } = setup({ replies: { [ISSUES_ROUTE]: reply } });

    const outcome = await app.createIssue(issueInput);

    expect(outcome).toEqual({ outcome: 'unknown' });
  });

  it('throws for a repo that is not owner/name, before any request', async () => {
    const { app, calls } = setup({ replies: {} });

    await expect(app.createIssue({ ...issueInput, repo: '../acme/widgets' })).rejects.toThrow(
      'The repository must be "owner/name"',
    );
    expect(calls).toHaveLength(0);
  });
});
