import { describe, expect, it } from 'vitest';

import { RunSummarySchema, TicketCardSchema } from '../src/index.ts';

const PULL_REQUEST_URL = 'https://github.com/demo/async-utils/pull/7';
const TRACE_PATH = '/project/proj1/traces/0af7651916cd43dd8448eb211c80319c';

const RUN = {
  id: 3,
  status: 'succeeded',
  workerId: 'headless-a1f3',
  agent: 'claude-headless',
  simulated: false,
  pullRequestUrl: PULL_REQUEST_URL,
  workspacePath: '/var/factory/workspaces/run-3/repo',
  hasLog: true,
  traceUrl: `https://langfuse.example.com${TRACE_PATH}`,
  sessionsStarted: 2,
  runCap: 2,
  currency: 'USD',
  usage: null,
};

describe('RunSummarySchema', () => {
  it('accepts a run with a pull request, a workspace and a log', () => {
    expect(RunSummarySchema.parse(RUN)).toEqual(RUN);
  });

  it('accepts a run that has none of the three', () => {
    const bare = {
      ...RUN,
      pullRequestUrl: null,
      workspacePath: null,
      hasLog: false,
      traceUrl: null,
    };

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

  it.each([
    'pullRequestUrl',
    'workspacePath',
    'hasLog',
    'traceUrl',
    'sessionsStarted',
    'runCap',
    'currency',
  ])('rejects a run without %s', (field) => {
    const rest: Record<string, unknown> = { ...RUN };

    delete rest[field];

    expect(RunSummarySchema.safeParse(rest).success).toBe(false);
  });

  it('accepts a run that has not started a session', () => {
    expect(RunSummarySchema.parse({ ...RUN, sessionsStarted: 0 }).sessionsStarted).toBe(0);
  });

  it.each([-1, 1.5, '2'])('rejects a sessionsStarted of %s', (sessionsStarted) => {
    expect(RunSummarySchema.safeParse({ ...RUN, sessionsStarted }).success).toBe(false);
  });

  it('accepts a run that never reserved a budget, so it has no cap', () => {
    expect(RunSummarySchema.parse({ ...RUN, runCap: null }).runCap).toBeNull();
  });

  it.each([0, -2, '2'])('rejects a runCap of %s', (runCap) => {
    expect(RunSummarySchema.safeParse({ ...RUN, runCap }).success).toBe(false);
  });

  it('rejects a hasLog that is not a boolean', () => {
    expect(RunSummarySchema.safeParse({ ...RUN, hasLog: 'yes' }).success).toBe(false);
  });

  it('traceUrl accepts http and https and null', () => {
    // http because a local Langfuse is served on it.
    const accepted = [
      `https://langfuse.example.com${TRACE_PATH}`,
      `http://localhost:3100${TRACE_PATH}`,
      null,
    ];

    for (const traceUrl of accepted) {
      expect(RunSummarySchema.parse({ ...RUN, traceUrl }).traceUrl).toBe(traceUrl);
    }
  });

  it('traceUrl refuses javascript:', () => {
    const traceUrl = 'javascript:alert(document.cookie)';

    expect(RunSummarySchema.safeParse({ ...RUN, traceUrl }).success).toBe(false);
  });

  it.each([
    ['ftp:', `ftp://langfuse.example.com${TRACE_PATH}`],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['a relative path', TRACE_PATH],
    ['not a url', 'open the trace'],
  ])('traceUrl refuses %s', (_label, traceUrl) => {
    expect(RunSummarySchema.safeParse({ ...RUN, traceUrl }).success).toBe(false);
  });
});

const CARD = {
  id: 7,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  stage: 'review',
  currentRun: RUN,
  latestEvent: null,
  usageTotal: null,
  retryable: false,
  stoppable: false,
  closable: false,
  hasMergeConflicts: false,
  hasFailedChecks: false,
  conflictsResolvable: false,
  checksFixable: false,
  updatedAt: '2026-11-30T07:31:06.000Z',
};

describe('TicketCardSchema', () => {
  it('carries whether the pull request has merge conflicts', () => {
    expect(TicketCardSchema.parse({ ...CARD, hasMergeConflicts: true }).hasMergeConflicts).toBe(
      true,
    );
  });

  it.each([undefined, null, 0, 'yes'])('rejects a hasMergeConflicts of %s', (hasMergeConflicts) => {
    expect(TicketCardSchema.safeParse({ ...CARD, hasMergeConflicts }).success).toBe(false);
  });

  it('carries the three fields on the current run', () => {
    const card = TicketCardSchema.parse(CARD);

    expect(card.currentRun).toMatchObject({ pullRequestUrl: PULL_REQUEST_URL, hasLog: true });
  });

  it('carries whether the ticket can be tried again', () => {
    expect(TicketCardSchema.parse({ ...CARD, retryable: true }).retryable).toBe(true);
  });

  it('rejects a card without retryable, or with one that is not a boolean', () => {
    const withoutRetryable: Record<string, unknown> = { ...CARD };

    delete withoutRetryable.retryable;

    expect(TicketCardSchema.safeParse(withoutRetryable).success).toBe(false);
    expect(TicketCardSchema.safeParse({ ...CARD, retryable: 'yes' }).success).toBe(false);
  });

  it.each([null, 0, 1])('rejects a retryable of %s', (retryable) => {
    expect(TicketCardSchema.safeParse({ ...CARD, retryable }).success).toBe(false);
  });
});
