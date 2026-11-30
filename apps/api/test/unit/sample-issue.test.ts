import { describe, expect, it } from 'vitest';

import { DEMO_ISSUE_BODY, DEMO_REPOSITORY, buildSampleIssue } from '../../src/cli/sample-issue.ts';

// Pinned: a changed hash would quietly create a second repo for the same --repo value.
const PINNED_BILLING_API_ID = 651_161_336;

const build = (overrides: Partial<Parameters<typeof buildSampleIssue>[0]> = {}) =>
  buildSampleIssue({ issueNumber: null, fail: false, repo: null, ...overrides });

describe('buildSampleIssue', () => {
  it('defaults to the plan demo issue', () => {
    expect(build()).toEqual({
      repository: DEMO_REPOSITORY,
      issue: {
        number: 12,
        title: 'Preserve input order in mapLimit',
        body: DEMO_ISSUE_BODY,
        labels: [],
      },
    });
  });

  it('numbers a generic issue with --issue', () => {
    expect(build({ issueNumber: 2 }).issue).toEqual({
      number: 2,
      title: 'Sample issue #2',
      body: 'A sample issue submitted by pnpm intake:sample.',
      labels: [],
    });
  });

  it('adds the fail label with --fail', () => {
    expect(build({ fail: true }).issue.labels).toEqual(['simulate:fail-check']);
  });

  it('targets another repo with a stable id with --repo', () => {
    const one = build({ repo: 'demo/billing-api' });

    expect(one.repository).toMatchObject({ owner: 'demo', name: 'billing-api' });
    expect(one.repository.githubId).toBe(PINNED_BILLING_API_ID);
    expect(one.repository.githubId).not.toBe(DEMO_REPOSITORY.githubId);
    expect(build({ repo: 'demo/billing-api' }).repository.githubId).toBe(one.repository.githubId);
  });
});
