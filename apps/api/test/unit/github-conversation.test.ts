import { describe, expect, it } from 'vitest';

import { INSTALLATION_TOKEN, setupGithubApp } from '../support/github-app-setup.ts';

const ISSUE_ROUTE = 'GET /repos/acme/widgets/issues/12/comments';
const REVIEW_ROUTE = 'GET /repos/acme/widgets/pulls/42/reviews/7';
const LINES_ROUTE = 'GET /repos/acme/widgets/pulls/42/comments';
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

const TARGET = { token: INSTALLATION_TOKEN, repo: 'acme/widgets' };
const REVIEW = { ...TARGET, number: 42, reviewId: 7 };

const comment = (body: string | null, login: string | null = 'octocat') => ({
  user: login === null ? null : { login },
  body,
});
const fullPage = Array.from({ length: PAGE_SIZE }, (_, index) => comment(`comment ${index}`));

describe('createGithubApp.fetchIssueComments', () => {
  it('keeps the author and the body, oldest first, and drops a comment with no user', async () => {
    const { app, calls } = setupGithubApp({
      replies: {
        [ISSUE_ROUTE]: { body: [comment('first'), comment('ghost', null), comment(null, 'hubot')] },
      },
    });

    await expect(app.fetchIssueComments({ ...TARGET, number: 12 })).resolves.toEqual([
      { author: 'octocat', body: 'first' },
      { author: 'hubot', body: '' },
    ]);
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.github.com/repos/acme/widgets/issues/12/comments?per_page=100&page=1',
    ]);
    expect(calls[0]?.headers).toMatchObject({ Authorization: `Bearer ${INSTALLATION_TOKEN}` });
  });

  it('follows the pages until a short one', async () => {
    const { app, calls } = setupGithubApp({
      replies: { [ISSUE_ROUTE]: [{ body: fullPage }, { body: [comment('last')] }] },
    });

    const comments = await app.fetchIssueComments({ ...TARGET, number: 12 });

    expect(comments).toHaveLength(PAGE_SIZE + 1);
    expect(comments.at(-1)).toEqual({ author: 'octocat', body: 'last' });
    expect(calls.map((call) => new URL(call.url).searchParams.get('page'))).toEqual(['1', '2']);
  });

  it('stops after ten pages', async () => {
    const { app, calls } = setupGithubApp({ replies: { [ISSUE_ROUTE]: { body: fullPage } } });

    await expect(app.fetchIssueComments({ ...TARGET, number: 12 })).resolves.toHaveLength(
      PAGE_SIZE * MAX_PAGES,
    );
    expect(calls).toHaveLength(MAX_PAGES);
  });
});

describe('createGithubApp.fetchReviewBody', () => {
  it.each([
    ['Please rename it.', 'Please rename it.'],
    [null, ''],
  ])('reads the body %s', async (body, expected) => {
    const { app } = setupGithubApp({ replies: { [REVIEW_ROUTE]: { body: { id: 7, body } } } });

    await expect(app.fetchReviewBody(REVIEW)).resolves.toBe(expected);
  });
});

const lineComment = (body: string, reviewId: number | null, line?: number | null) => ({
  path: `src/${body}.ts`,
  pull_request_review_id: reviewId,
  line,
  body,
});

describe('createGithubApp.fetchReviewLineComments', () => {
  it('keeps only the comments of the review, with a null line when GitHub gives none', async () => {
    const { app, calls } = setupGithubApp({
      replies: {
        [LINES_ROUTE]: {
          // Newest first, as asked for.
          body: [
            lineComment('here', 7, 3),
            lineComment('other', 8, 4),
            lineComment('outdated', 7, null),
            lineComment('unlined', 7),
            lineComment('orphan', null, 5),
          ],
        },
      },
    });

    await expect(app.fetchReviewLineComments(REVIEW)).resolves.toEqual([
      { path: 'src/unlined.ts', line: null, body: 'unlined' },
      { path: 'src/outdated.ts', line: null, body: 'outdated' },
      { path: 'src/here.ts', line: 3, body: 'here' },
    ]);
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.github.com/repos/acme/widgets/pulls/42/comments?sort=created&direction=desc&per_page=100&page=1',
    ]);
  });

  it('reads past a full page that holds only another review', async () => {
    const others = Array.from({ length: PAGE_SIZE }, () => lineComment('other', 8, 1));
    const { app } = setupGithubApp({
      replies: { [LINES_ROUTE]: [{ body: others }, { body: [lineComment('mine', 7, 2)] }] },
    });

    await expect(app.fetchReviewLineComments(REVIEW)).resolves.toEqual([
      { path: 'src/mine.ts', line: 2, body: 'mine' },
    ]);
  });
});

describe('createGithubApp conversation failures', () => {
  it('names only the status and the path', async () => {
    const reply = { status: 404, body: { message: 'comment text' } };
    const { app } = setupGithubApp({
      replies: { [ISSUE_ROUTE]: reply, [REVIEW_ROUTE]: reply, [LINES_ROUTE]: reply },
    });

    await expect(app.fetchIssueComments({ ...TARGET, number: 12 })).rejects.toMatchObject({
      message: 'GitHub request failed: 404 GET /repos/acme/widgets/issues/12/comments',
    });
    await expect(app.fetchReviewBody(REVIEW)).rejects.toMatchObject({
      message: 'GitHub request failed: 404 GET /repos/acme/widgets/pulls/42/reviews/7',
    });
    await expect(app.fetchReviewLineComments(REVIEW)).rejects.toMatchObject({
      message: 'GitHub request failed: 404 GET /repos/acme/widgets/pulls/42/comments',
    });
  });
});
