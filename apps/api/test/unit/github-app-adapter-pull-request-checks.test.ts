import { describe, expect, it } from 'vitest';

import { INSTALLATION_TOKEN, setupGithubApp } from '../support/github-app-setup.ts';

const SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PULL_ROUTE = 'GET /repos/acme/widgets/pulls/7';
const RUNS_ROUTE = `GET /repos/acme/widgets/commits/${SHA}/check-runs`;
const FETCH_INPUT = { token: INSTALLATION_TOKEN, repo: 'acme/widgets', number: 7 };

const setup = ({
  runs,
  total = runs.length,
  state = 'open',
}: {
  runs: { status: string; conclusion: string | null }[];
  total?: number;
  state?: string;
}) =>
  setupGithubApp({
    replies: {
      [PULL_ROUTE]: { body: { state, head: { sha: SHA } } },
      [RUNS_ROUTE]: { body: { total_count: total, check_runs: runs } },
    },
  });

const done = (conclusion: string) => ({ status: 'completed', conclusion });

describe('createGithubApp.fetchPullRequestChecks', () => {
  it.each([
    ['every run succeeded', [done('success'), done('success')], 'passed'],
    ['one run failed', [done('success'), done('failure')], 'failed'],
    ['one run was cancelled', [done('cancelled')], 'failed'],
    [
      'one run is still running',
      [done('failure'), { status: 'in_progress', conclusion: null }],
      'pending',
    ],
    ['there are no runs', [], 'pending'],
  ] as const)('reports %s', async (_name, runs, expected) => {
    const { app, calls } = setup({ runs: [...runs] });

    await expect(app.fetchPullRequestChecks(FETCH_INPUT)).resolves.toBe(expected);
    expect(new URL(calls[1]?.url ?? '').pathname).toBe(
      `/repos/acme/widgets/commits/${SHA}/check-runs`,
    );
  });

  it('gives no answer while some runs are on a page not read', async () => {
    const { app } = setup({ runs: [done('success')], total: 101 });

    await expect(app.fetchPullRequestChecks(FETCH_INPUT)).resolves.toBe('pending');
  });

  it('reports a closed pull request without reading its checks', async () => {
    const { app, calls } = setup({ runs: [done('failure')], state: 'closed' });

    await expect(app.fetchPullRequestChecks(FETCH_INPUT)).resolves.toBe('closed');
    expect(calls).toHaveLength(1);
  });
});
