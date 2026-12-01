import type { RepoList } from '@agent-factory/contracts';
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

  it('shows the whole board when ?repo= is not a repository id', async () => {
    const fetchStub = stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': respondOk({ body: EMPTY_BOARD }),
    });

    renderRoute({ path: '/?repo=abc' });

    expect(await screen.findByText(/No tickets yet/)).toBeVisible();
    expect(fetchStub.callCountOf('GET /api/tickets')).toBe(1);
  });
});
