import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GithubApp } from '../../src/adapters/github/github-app-adapter.ts';
import { GITHUB_REQUEST_TIMEOUT_MS } from '../../src/entities/run-constants.ts';
import type { CallLimits, GithubPort } from '../../src/entities/run-ports.ts';
import { INSTALLATION_TOKEN, setupGithubApp as setup } from '../support/github-app-setup.ts';

const INSTALLATION_ID = 7;
const REPO = 'acme/widgets';
const LOWER_TIMEOUT_MS = 5_000;
const ABOVE_CAP_TIMEOUT_MS = GITHUB_REQUEST_TIMEOUT_MS * 4;
const HTTP_CREATED = 201;

const REPLIES = {
  [`POST /app/installations/${INSTALLATION_ID}/access_tokens`]: {
    status: HTTP_CREATED,
    body: { token: INSTALLATION_TOKEN },
  },
  'GET /repos/acme/widgets': { body: { default_branch: 'main' } },
  'POST /repos/acme/widgets/pulls': {
    status: HTTP_CREATED,
    body: { number: 3, html_url: 'https://github.com/acme/widgets/pull/3' },
  },
  'POST /repos/acme/widgets/pulls/3/requested_reviewers': { status: HTTP_CREATED, body: {} },
  'GET /repos/acme/widgets/pulls': { body: [] },
  'PATCH /repos/acme/widgets/pulls/3': { body: {} },
  'GET /repos/acme/widgets/issues/3': { body: { title: 'x', body: null, state: 'open' } },
};

// Every method that takes limits and makes one request, each calling its own route. botIdentity
// makes two, so github-app-adapter-identity.test.ts holds its limits tests.
const CALLS: Record<string, (input: { app: GithubApp; limits: CallLimits }) => Promise<unknown>> = {
  mintInstallationToken: ({ app, limits }) =>
    app.mintInstallationToken({ installationId: INSTALLATION_ID, repo: REPO, ...limits }),
  fetchDefaultBranch: ({ app, limits }) =>
    app.fetchDefaultBranch({ token: INSTALLATION_TOKEN, repo: REPO, ...limits }),
  openPullRequest: ({ app, limits }) =>
    app.openPullRequest({
      token: INSTALLATION_TOKEN,
      repo: REPO,
      head: 'factory/af-9',
      base: 'main',
      title: 'AF-9: x',
      body: 'body',
      ...limits,
    }),
  requestReview: ({ app, limits }) =>
    app.requestReview({
      token: INSTALLATION_TOKEN,
      repo: REPO,
      number: 3,
      reviewer: 'octocat',
      ...limits,
    }),
  findPullRequestByBranch: ({ app, limits }) =>
    app.findPullRequestByBranch({
      token: INSTALLATION_TOKEN,
      repo: REPO,
      branch: 'factory/issue-3',
      ...limits,
    }),
  updatePullRequest: ({ app, limits }) =>
    app.updatePullRequest({
      token: INSTALLATION_TOKEN,
      repo: REPO,
      number: 3,
      body: 'body',
      reopen: false,
      ...limits,
    }),
  fetchIssue: ({ app, limits }) =>
    app.fetchIssue({ token: INSTALLATION_TOKEN, repo: REPO, number: 3, ...limits }),
};
const NAMES = Object.keys(CALLS);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createGithubApp signals', () => {
  it.each(NAMES)('%s forwards the caller signal: aborting it aborts the request', async (name) => {
    const { app, calls } = setup({ replies: REPLIES });
    const controller = new AbortController();

    await CALLS[name]?.({ app, limits: { signal: controller.signal } });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.signal?.aborted).toBe(false);

    controller.abort();

    expect(calls[0]?.signal?.aborted).toBe(true);
  });

  it.each(NAMES)(
    '%s rejects when the signal aborts mid-request, and the request sees it',
    async (name) => {
      const hanging = Object.fromEntries(
        Object.entries(REPLIES).map(([route, reply]) => [route, { ...reply, hang: true }]),
      );
      const { app, calls } = setup({ replies: hanging });
      const controller = new AbortController();
      const reason = new Error('operator stop');
      const outcome = expect(
        CALLS[name]?.({ app, limits: { signal: controller.signal } }),
      ).rejects.toBe(reason);

      await vi.waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.signal?.aborted).toBe(false);
      controller.abort(reason);
      await outcome;

      expect(calls[0]?.signal?.aborted).toBe(true);
    },
  );

  it.each(NAMES)(
    '%s rejects on a signal that was aborted before the call, with no request',
    async (name) => {
      const { app, calls } = setup({ replies: REPLIES });

      await expect(
        CALLS[name]?.({ app, limits: { signal: AbortSignal.abort() } }),
      ).rejects.toThrow();
      expect(calls).toHaveLength(0);
    },
  );

  it('keeps a request without a signal on the timeout alone', async () => {
    const { app, calls } = setup({ replies: REPLIES });

    await CALLS.fetchDefaultBranch?.({ app, limits: {} });

    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]?.signal?.aborted).toBe(false);
  });
});

describe('createGithubApp timeouts', () => {
  it.each(NAMES)('%s uses a caller timeout below the cap', async (name) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { app } = setup({ replies: REPLIES });

    await CALLS[name]?.({ app, limits: { timeoutMs: LOWER_TIMEOUT_MS } });

    expect(timeout).toHaveBeenCalledExactlyOnceWith(LOWER_TIMEOUT_MS);
  });

  it.each(NAMES)(
    '%s clamps a caller timeout above the cap to GITHUB_REQUEST_TIMEOUT_MS',
    async (name) => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      const { app } = setup({ replies: REPLIES });

      await CALLS[name]?.({ app, limits: { timeoutMs: ABOVE_CAP_TIMEOUT_MS } });

      expect(timeout).toHaveBeenCalledExactlyOnceWith(GITHUB_REQUEST_TIMEOUT_MS);
    },
  );

  it.each(NAMES)('%s uses the cap when the caller gives no timeout', async (name) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { app } = setup({ replies: REPLIES });

    await CALLS[name]?.({ app, limits: {} });

    expect(timeout).toHaveBeenCalledExactlyOnceWith(GITHUB_REQUEST_TIMEOUT_MS);
  });

  it('aborts a stalled request when the timeout passes', async () => {
    const { app, calls } = setup({ replies: { 'GET /repos/acme/widgets': { hang: true } } });
    const outcome = expect(
      CALLS.fetchDefaultBranch?.({ app, limits: { timeoutMs: 50 } }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });

    await outcome;

    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});

// Typed against the port, so adding a method to GithubPort fails the typecheck until it is listed.
const PORT_METHODS: Record<keyof GithubPort, true> = {
  botIdentity: true,
  fetchDefaultBranch: true,
  fetchIssue: true,
  findPullRequestByBranch: true,
  mintInstallationToken: true,
  openPullRequest: true,
  requestReview: true,
  updatePullRequest: true,
};

describe('createGithubApp', () => {
  it('offers every method of GithubPort and nothing else', () => {
    const { app } = setup({ replies: {} });

    expect(Object.keys(app).sort()).toEqual(Object.keys(PORT_METHODS).sort());
  });
});
