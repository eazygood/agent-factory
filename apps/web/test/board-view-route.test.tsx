import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { respondOk, stubApi } from './fetch-stub.ts';
import { BILLING_CARD, EMPTY_BOARD, REPOS, renderRoute } from './route-fixtures.tsx';

const stubBillingBoard = () =>
  stubApi({
    'GET /api/repos': respondOk({ body: REPOS }),
    'GET /api/tickets': respondOk({ body: { tickets: [BILLING_CARD] } }),
    'GET /api/tickets?repoId=2': respondOk({ body: { tickets: [BILLING_CARD] } }),
  });

describe('board view route', () => {
  it('renders a table for ?view=table', async () => {
    stubBillingBoard();

    renderRoute({ path: '/?view=table' });

    expect(await screen.findByRole('table')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Queued column' })).toBeNull();
  });

  it('shows the board columns for an unknown ?view=', async () => {
    stubBillingBoard();

    renderRoute({ path: '/?view=bogus' });

    expect(await screen.findByRole('region', { name: 'Queued column' })).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('keeps the repository filter when Table is chosen', async () => {
    stubBillingBoard();
    const router = renderRoute({ path: '/?repo=2' });

    await userEvent.click(await screen.findByRole('link', { name: 'Table' }));

    expect(await screen.findByRole('table')).toBeVisible();
    expect(router.state.location.search).toEqual({ repo: 2, view: 'table' });
  });

  it('keeps the table when the repository filter changes', async () => {
    stubBillingBoard();
    const router = renderRoute({ path: '/?view=table' });

    await screen.findByRole('option', { name: 'demo/billing-api' });
    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'demo/billing-api');

    expect(await screen.findByDisplayValue('demo/billing-api')).toBeInTheDocument();
    expect(router.state.location.search).toEqual({ repo: 2, view: 'table' });
    expect(screen.getByRole('table')).toBeVisible();
  });

  it('returns to the board URL, still filtered, when Board is chosen', async () => {
    stubBillingBoard();
    const router = renderRoute({ path: '/?repo=2&view=table' });

    await userEvent.click(await screen.findByRole('link', { name: 'Board' }));

    expect(await screen.findByRole('region', { name: 'Queued column' })).toBeVisible();
    expect(router.state.location.search).toEqual({ repo: 2 });
  });

  it('marks the current view with aria-current', async () => {
    stubBillingBoard();

    renderRoute({ path: '/?repo=2&view=table' });

    expect(await screen.findByRole('link', { name: 'Table' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Board' })).not.toHaveAttribute('aria-current');
  });

  it('marks the board as current for the default URL', async () => {
    stubBillingBoard();

    renderRoute({ path: '/' });

    expect(await screen.findByRole('link', { name: 'Board' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Table' })).not.toHaveAttribute('aria-current');
  });

  it('shows the empty-board hint instead of an empty table', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': respondOk({ body: EMPTY_BOARD }),
    });

    renderRoute({ path: '/?view=table' });

    expect(await screen.findByText(/No tickets yet/)).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
