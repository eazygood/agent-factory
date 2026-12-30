import type { RunSummary, TicketCard } from '@agent-factory/contracts';
import { screen } from '@testing-library/react';

import { respondOk, stubApi } from './fetch-stub.ts';
import { REPOS, renderRoute } from './route-fixtures.tsx';
import { buildUsageTotal } from './usage-fixtures.ts';

const MS_PER_MINUTE = 60_000;

const minutesAgo = ({ minutes }: { minutes: number }) =>
  new Date(Date.now() - minutes * MS_PER_MINUTE).toISOString();

const buildCard = (overrides: Partial<TicketCard>): TicketCard => ({
  id: 1,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: 1,
  title: 'A ticket',
  stage: 'queued',
  currentRun: null,
  latestEvent: null,
  usageTotal: null,
  retryable: false,
  stoppable: false,
  closable: false,
  hasMergeConflicts: false,
  hasFailedChecks: false,
  conflictsResolvable: false,
  checksFixable: false,
  updatedAt: minutesAgo({ minutes: 1 }),
  ...overrides,
});

const SIMULATED_RUN: RunSummary = {
  id: 3,
  status: 'running',
  workerId: 'worker-a1f3',
  agent: 'simulated',
  simulated: true,
  pullRequestUrl: null,
  workspacePath: null,
  hasLog: false,
  traceUrl: null,
  sessionsStarted: 0,
  runCap: null,
  currency: 'USD',
  usage: null,
};

const HEADLESS_RUN: RunSummary = {
  id: 5,
  status: 'running',
  workerId: 'w-1',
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
};

export const OLDEST = buildCard({
  id: 1,
  issueNumber: 11,
  title: 'Oldest ticket',
  updatedAt: minutesAgo({ minutes: 30 }),
});

export const SIMULATED = buildCard({
  id: 2,
  issueNumber: 12,
  title: 'Simulated ticket',
  stage: 'in_progress',
  currentRun: SIMULATED_RUN,
  latestEvent: {
    type: 'file_inspected',
    message: 'Inspected src/map-limit.ts',
    simulated: true,
    createdAt: minutesAgo({ minutes: 1 }),
  },
  updatedAt: minutesAgo({ minutes: 1 }),
});

export const HEADLESS = buildCard({
  id: 3,
  repo: { id: 2, owner: 'demo', name: 'billing-api' },
  issueNumber: 13,
  title: 'Headless ticket',
  stage: 'review',
  currentRun: HEADLESS_RUN,
  updatedAt: minutesAgo({ minutes: 10 }),
});

export const METERED = buildCard({
  id: 4,
  issueNumber: 14,
  title: 'Metered ticket',
  stage: 'in_progress',
  usageTotal: buildUsageTotal({ atLeast: true, live: true }),
  updatedAt: minutesAgo({ minutes: 5 }),
});

const TIMELINE = { ticket: HEADLESS, events: [], runs: [] };

export const TABLE_PATH = '/?view=table';

export const renderTable = ({ tickets }: { tickets: TicketCard[] }) => {
  stubApi({
    'GET /api/repos': respondOk({ body: REPOS }),
    'GET /api/tickets': respondOk({ body: { tickets } }),
    'GET /api/tickets/3': respondOk({ body: TIMELINE }),
  });

  return renderRoute({ path: TABLE_PATH });
};

export const rowOf = ({ title }: { title: string }) =>
  screen.findByRole('row', { name: new RegExp(title) });
