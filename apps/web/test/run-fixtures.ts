import type { RunSummary, TicketCard } from '@agent-factory/contracts';

export const PULL_REQUEST_URL = 'https://github.com/demo/async-utils/pull/7';
export const WORKSPACE_PATH = '/Users/dev/.agent-factory/workspaces/run-3/repo';

// A headless run that has produced nothing yet: no pull request, no workspace, no log.
export const buildRun = (overrides: Partial<RunSummary> = {}): RunSummary => ({
  id: 3,
  status: 'running',
  workerId: 'headless-a1f3',
  agent: 'claude-headless',
  simulated: false,
  pullRequestUrl: null,
  workspacePath: null,
  hasLog: false,
  sessionsStarted: 0,
  usage: null,
  ...overrides,
});

export const buildCard = (overrides: Partial<TicketCard> = {}): TicketCard => ({
  id: 7,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  stage: 'review',
  currentRun: buildRun(),
  latestEvent: null,
  usageTotal: null,
  retryable: false,
  updatedAt: '2026-11-30T07:31:06.000Z',
  ...overrides,
});
