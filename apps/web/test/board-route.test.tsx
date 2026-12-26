import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { respondOk, stubApi } from './fetch-stub.ts';
import {
  BILLING_CARD,
  BILLING_TIMELINE,
  EMPTY_BOARD,
  REPOS,
  renderRoute,
} from './route-fixtures.tsx';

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

  it('keeps the plain tab title on the board', async () => {
    document.title = 'Agent Factory';
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': respondOk({ body: EMPTY_BOARD }),
    });
    renderRoute({ path: '/' });

    await screen.findByRole('option', { name: 'demo/billing-api' });
    expect(document.title).toBe('Agent Factory');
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
