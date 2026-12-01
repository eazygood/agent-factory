import type { RepoList, TicketCard, TicketTimeline } from '@agent-factory/contracts';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { createAppRouter } from '../src/router.tsx';
import { respondOk, stubApi } from './fetch-stub.ts';
import { renderWithQuery } from './render.tsx';

const REPOS: RepoList = {
  repos: [
    { id: 1, githubId: 101, owner: 'demo', name: 'async-utils', status: 'connected' },
    { id: 2, githubId: 102, owner: 'demo', name: 'billing-api', status: 'connected' },
  ],
};

const EMPTY_BOARD = { tickets: [] };

const BILLING_REPO = { id: 2, owner: 'demo', name: 'billing-api' };

const BILLING_CARD: TicketCard = {
  id: 9,
  repo: BILLING_REPO,
  issueNumber: 4,
  title: 'Retry helper swallows errors',
  stage: 'queued',
  currentRun: null,
  latestEvent: null,
  updatedAt: new Date().toISOString(),
};

const BILLING_TIMELINE: TicketTimeline = {
  ticket: { ...BILLING_CARD, currentRun: null },
  events: [],
};

const renderRoute = ({ path }: { path: string }) => {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });

  renderWithQuery(<RouterProvider router={router} />);

  return router;
};

describe('board route', () => {
  it('keeps the repository filter in the URL', async () => {
    const fetchStub = stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': respondOk({ body: EMPTY_BOARD }),
      'GET /api/tickets?repoId=2': respondOk({ body: EMPTY_BOARD }),
    });
    const router = renderRoute({ path: '/' });

    await screen.findByRole('option', { name: 'demo/billing-api' });
    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'demo/billing-api');

    expect(await screen.findByDisplayValue('demo/billing-api')).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ repo: 2 });
    expect(fetchStub.callCountOf('GET /api/tickets?repoId=2')).toBeGreaterThan(0);
  });

  it('drops the filter from the URL when All repositories is chosen', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': respondOk({ body: EMPTY_BOARD }),
      'GET /api/tickets?repoId=2': respondOk({ body: EMPTY_BOARD }),
    });
    const router = renderRoute({ path: '/?repo=2' });

    await screen.findByRole('option', { name: 'demo/billing-api' });
    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'All repositories');

    expect(await screen.findByDisplayValue('All repositories')).toBeInTheDocument();
    expect(router.state.location.search).toEqual({});
  });

  it('shows the repository from ?repo= as selected', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets?repoId=2': respondOk({ body: EMPTY_BOARD }),
    });

    renderRoute({ path: '/?repo=2' });

    expect(await screen.findByDisplayValue('demo/billing-api')).toBeInTheDocument();
  });

  it.each(['abc', '3000000000'])(
    'shows the whole board when ?repo=%s is not a repository id',
    async (repo) => {
      const fetchStub = stubApi({
        'GET /api/repos': respondOk({ body: REPOS }),
        'GET /api/tickets': respondOk({ body: EMPTY_BOARD }),
      });

      renderRoute({ path: `/?repo=${repo}` });

      expect(await screen.findByText(/No tickets yet/)).toBeVisible();
      expect(fetchStub.callCountOf('GET /api/tickets')).toBe(1);
    },
  );

  it('returns to the filtered board from a ticket timeline', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets?repoId=2': respondOk({ body: { tickets: [BILLING_CARD] } }),
      'GET /api/tickets/9': respondOk({ body: BILLING_TIMELINE }),
    });
    const router = renderRoute({ path: '/?repo=2' });

    await userEvent.click(await screen.findByRole('link', { name: /Retry helper/ }));
    await userEvent.click(await screen.findByRole('link', { name: '← Board' }));

    expect(await screen.findByDisplayValue('demo/billing-api')).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ repo: 2 });
  });

  it('goes to the unfiltered board when the timeline was opened directly', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': respondOk({ body: EMPTY_BOARD }),
      'GET /api/tickets/9': respondOk({ body: BILLING_TIMELINE }),
    });
    const router = renderRoute({ path: '/tickets/9' });

    await userEvent.click(await screen.findByRole('link', { name: '← Board' }));

    expect(await screen.findByText(/No tickets yet/)).toBeVisible();
    expect(router.state.location.pathname).toBe('/');
  });
});
