import { describe, expect, it } from 'vitest';

import { RunSummarySchema, TicketCardSchema } from '../src/index.ts';

const PULL_REQUEST_URL = 'https://github.com/demo/async-utils/pull/7';

const RUN = {
  id: 3,
  status: 'succeeded',
  workerId: 'headless-a1f3',
  agent: 'claude-headless',
  simulated: false,
  pullRequestUrl: PULL_REQUEST_URL,
  workspacePath: '/var/factory/workspaces/run-3/repo',
  hasLog: true,
  usage: null,
};

describe('RunSummarySchema', () => {
  it('accepts a run with a pull request, a workspace and a log', () => {
    expect(RunSummarySchema.parse(RUN)).toEqual(RUN);
  });

  it('accepts a run that has none of the three', () => {
    const bare = { ...RUN, pullRequestUrl: null, workspacePath: null, hasLog: false };

    expect(RunSummarySchema.parse(bare)).toEqual(bare);
  });

  it.each([
    ['javascript:', 'javascript:alert(document.cookie)'],
    ['http:', 'http://github.com/demo/async-utils/pull/7'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['a relative path', '/demo/async-utils/pull/7'],
    ['not a url', 'pull request seven'],
  ])('rejects a pullRequestUrl that is %s', (_label, pullRequestUrl) => {
    expect(RunSummarySchema.safeParse({ ...RUN, pullRequestUrl }).success).toBe(false);
  });

  it.each(['pullRequestUrl', 'workspacePath', 'hasLog'])('rejects a run without %s', (field) => {
    const rest: Record<string, unknown> = { ...RUN };

    delete rest[field];

    expect(RunSummarySchema.safeParse(rest).success).toBe(false);
  });

  it('rejects a hasLog that is not a boolean', () => {
    expect(RunSummarySchema.safeParse({ ...RUN, hasLog: 'yes' }).success).toBe(false);
  });
});

describe('TicketCardSchema', () => {
  it('carries the three fields on the current run', () => {
    const card = TicketCardSchema.parse({
      id: 7,
      repo: { id: 1, owner: 'demo', name: 'async-utils' },
      issueNumber: 12,
      title: 'Preserve input order in mapLimit',
      stage: 'review',
      currentRun: RUN,
      latestEvent: null,
      usageTotal: null,
      updatedAt: '2026-11-30T07:31:06.000Z',
    });

    expect(card.currentRun).toMatchObject({ pullRequestUrl: PULL_REQUEST_URL, hasLog: true });
  });
});
