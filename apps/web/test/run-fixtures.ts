import type { RunSummary, TicketCard, TimelineEvent } from '@agent-factory/contracts';

export const PULL_REQUEST_URL = 'https://github.com/demo/async-utils/pull/7';
export const TRACE_URL =
  'http://localhost:3100/project/proj1/traces/0af7651916cd43dd8448eb211c80319c';
export const WORKSPACE_PATH = '/Users/dev/.agent-factory/workspaces/run-3/repo';

// A headless run that has produced nothing yet: no pull request, no workspace, no log, no trace.
export const buildRun = (overrides: Partial<RunSummary> = {}): RunSummary => ({
  id: 3,
  status: 'running',
  workerId: 'headless-a1f3',
  agent: 'claude-headless',
  simulated: false,
  pullRequestUrl: null,
  workspacePath: null,
  hasLog: false,
  traceUrl: null,
  sessionsStarted: 0,
  runCap: null,
  currency: 'USD',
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
  stoppable: false,
  closable: false,
  hasMergeConflicts: false,
  hasFailedChecks: false,
  conflictsResolvable: false,
  checksFixable: false,
  updatedAt: '2026-11-30T07:31:06.000Z',
  ...overrides,
});

export const buildEvent = (overrides: Partial<TimelineEvent> = {}): TimelineEvent => ({
  id: 1,
  type: 'ticket_created',
  actor: 'intake',
  message: 'Ticket created',
  simulated: false,
  payload: null,
  createdAt: '2026-11-30T07:31:02.000Z',
  ...overrides,
});
