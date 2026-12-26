import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { StopButton } from '../src/shared/StopButton.tsx';
import { respondWith, stubApi } from './fetch-stub.ts';
import { renderWithQuery } from './render.tsx';

const STOP_ROUTE = 'POST /api/tickets/7/stop';

const renderButton = () => renderWithQuery(<StopButton ticketId={7} />);

describe('StopButton', () => {
  afterEach(() => vi.restoreAllMocks());

  it('posts nothing when the confirmation is declined', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchStub = stubApi({ [STOP_ROUTE]: respondWith({ status: 202, body: { runId: 1 } }) });

    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

    expect(fetchStub.callCountOf(STOP_ROUTE)).toBe(0);
  });

  it('posts once to the stop path when confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetchStub = stubApi({ [STOP_ROUTE]: respondWith({ status: 202, body: { runId: 1 } }) });

    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

    await waitFor(() => expect(fetchStub.callCountOf(STOP_ROUTE)).toBe(1));
  });

  it('shows the refusal message when the server answers 409', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    stubApi({
      [STOP_ROUTE]: respondWith({
        status: 409,
        body: { error: { code: 'invalid_request', message: 'Nothing to stop' } },
      }),
    });

    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing to stop');
  });
});
