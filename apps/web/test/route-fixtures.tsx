import type { RepoList, TicketCard, TicketTimeline } from '@agent-factory/contracts';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';

import { createAppRouter } from '../src/router.tsx';
import { renderWithQuery } from './render.tsx';

export const REPOS: RepoList = {
  repos: [
    { id: 1, githubId: 101, owner: 'demo', name: 'async-utils', status: 'connected' },
    { id: 2, githubId: 102, owner: 'demo', name: 'billing-api', status: 'connected' },
  ],
};

export const EMPTY_BOARD = { tickets: [] };

export const BILLING_CARD: TicketCard = {
  id: 9,
  repo: { id: 2, owner: 'demo', name: 'billing-api' },
  issueNumber: 4,
  title: 'Retry helper swallows errors',
  stage: 'queued',
  currentRun: null,
  latestEvent: null,
  usageTotal: null,
  retryable: false,
  hasMergeConflicts: false,
  updatedAt: new Date().toISOString(),
};

export const BILLING_TIMELINE: TicketTimeline = {
  ticket: { ...BILLING_CARD, currentRun: null },
  events: [],
  runs: [],
};

export const renderRoute = ({ path }: { path: string }) => {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });

  renderWithQuery(<RouterProvider router={router} />);

  return router;
};
