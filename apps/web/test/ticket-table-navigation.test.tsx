import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { respondOk, stubApi } from './fetch-stub.ts';
import { REPOS, renderRoute } from './route-fixtures.tsx';
import { HEADLESS, OLDEST, TABLE_PATH, renderTable, rowOf } from './ticket-table-fixtures.tsx';

describe('ticket table navigation', () => {
  it('opens the timeline when a row is clicked outside the link', async () => {
    const router = renderTable({ tickets: [OLDEST, HEADLESS] });

    const row = await rowOf({ title: 'Headless ticket' });

    await userEvent.click(within(row).getByText('demo/billing-api'));

    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets/3'));
  });

  it('links the title to the timeline', async () => {
    renderTable({ tickets: [HEADLESS] });

    const row = await rowOf({ title: 'Headless ticket' });

    expect(within(row).getByRole('link', { name: '#13 Headless ticket' })).toHaveAttribute(
      'href',
      '/tickets/3',
    );
  });

  it('leaves a modified click on the title to the browser', async () => {
    const router = renderTable({ tickets: [HEADLESS] });

    const row = await rowOf({ title: 'Headless ticket' });

    fireEvent.click(within(row).getByRole('link'), { metaKey: true });

    expect(router.state.location.pathname).toBe('/');
  });

  it('shows the loading status before the tickets arrive', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': () => new Promise<Response>(() => undefined),
    });

    renderRoute({ path: TABLE_PATH });

    expect(await screen.findByRole('status')).toHaveTextContent('Loading board…');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows the error notice instead of the table when the API is unreachable', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': () => Promise.reject(new Error('connection refused')),
    });

    renderRoute({ path: TABLE_PATH });

    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
