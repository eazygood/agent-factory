import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createAppRouter } from '../src/router.tsx';
import { stubApi } from './fetch-stub.ts';
import { renderWithQuery } from './render.tsx';

const renderRoute = ({ path }: { path: string }) => {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [path] }) });

  renderWithQuery(<RouterProvider router={router} />);
};

describe('ticket route', () => {
  it.each(['/tickets/abc', '/tickets/0', '/tickets/1.5', '/tickets/3000000000'])(
    'renders not-found for %s without calling the API',
    async (path) => {
      const fetchStub = stubApi({});

      renderRoute({ path });

      expect(await screen.findByText('Page not found')).toBeVisible();
      expect(fetchStub).not.toHaveBeenCalled();
    },
  );
});
