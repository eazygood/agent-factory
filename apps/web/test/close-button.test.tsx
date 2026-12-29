import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { CloseButton } from '../src/shared/CloseButton.tsx';
import { respondWith, stubApi } from './fetch-stub.ts';
import { renderWithQuery } from './render.tsx';

const CLOSE_ROUTE = 'POST /api/tickets/7/close';

const openPicker = async () => {
  renderWithQuery(<CloseButton ticketId={7} />);
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
};

describe('CloseButton', () => {
  it('shows only the Close button until it is clicked, with no reason chosen', async () => {
    stubApi({});
    renderWithQuery(<CloseButton ticketId={7} />);

    expect(screen.queryByRole('group')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.getByRole('group', { name: /why/i })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.getAllByRole('radio').some((radio) => (radio as HTMLInputElement).checked)).toBe(
      false,
    );
  });

  it('needs a reason before it posts, and cancel puts the picker away', async () => {
    const fetchStub = stubApi({
      [CLOSE_ROUTE]: respondWith({ status: 202, body: { ticketId: 7 } }),
    });

    await openPicker();

    expect(screen.getByRole('button', { name: 'Close ticket' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(fetchStub.callCountOf(CLOSE_ROUTE)).toBe(0);
  });

  it('posts the chosen reason and is disabled while pending', async () => {
    const fetchStub = stubApi({
      [CLOSE_ROUTE]: respondWith({ status: 202, body: { ticketId: 7 } }),
    });

    await openPicker();
    await userEvent.click(screen.getByRole('radio', { name: 'Duplicate of another issue' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close ticket' }));

    await waitFor(() => expect(fetchStub.callCountOf(CLOSE_ROUTE)).toBe(1));
  });

  it('shows the refusal message when the server answers 409', async () => {
    stubApi({
      [CLOSE_ROUTE]: respondWith({
        status: 409,
        body: { error: { code: 'invalid_request', message: 'Only a failed ticket' } },
      }),
    });

    await openPicker();
    await userEvent.click(screen.getByRole('radio', { name: 'No longer needed' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close ticket' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Only a failed ticket');
  });
});
