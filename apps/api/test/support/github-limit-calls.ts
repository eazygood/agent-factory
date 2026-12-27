import type { GithubApp } from '../../src/adapters/github/github-app-adapter.ts';
import type { CallLimits } from '../../src/entities/run-ports.ts';
import { INSTALLATION_TOKEN } from './github-app-setup.ts';

const INSTALLATION_ID = 7;
const REPO = 'acme/widgets';
const HTTP_CREATED = 201;

// One canned reply per route the calls below make.
export const REPLIES = {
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
  'GET /repos/acme/widgets/pulls/3': { body: { state: 'open', mergeable: true } },
  'GET /repos/acme/widgets/issues/3/comments': { body: [] },
  'GET /repos/acme/widgets/pulls/3/reviews/5': { body: { body: null } },
  'GET /repos/acme/widgets/pulls/3/comments': { body: [] },
};

// Every method that takes limits and makes one request, each calling its own route. botIdentity
// makes two, so github-app-adapter-identity.test.ts holds its limits tests.
export const CALLS: Record<
  string,
  (input: { app: GithubApp; limits: CallLimits }) => Promise<unknown>
> = {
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
  fetchPullRequestMergeStatus: ({ app, limits }) =>
    app.fetchPullRequestMergeStatus({
      token: INSTALLATION_TOKEN,
      repo: REPO,
      number: 3,
      ...limits,
    }),
  fetchIssueComments: ({ app, limits }) =>
    app.fetchIssueComments({ token: INSTALLATION_TOKEN, repo: REPO, number: 3, ...limits }),
  fetchReviewBody: ({ app, limits }) =>
    app.fetchReviewBody({
      token: INSTALLATION_TOKEN,
      repo: REPO,
      number: 3,
      reviewId: 5,
      ...limits,
    }),
  fetchReviewLineComments: ({ app, limits }) =>
    app.fetchReviewLineComments({
      token: INSTALLATION_TOKEN,
      repo: REPO,
      number: 3,
      reviewId: 5,
      ...limits,
    }),
};
export const NAMES = Object.keys(CALLS);
