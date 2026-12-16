import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { boardQueryKey } from '../src/api/board-queries.ts';
import { ticketTimelineQueryKey } from '../src/api/ticket-queries.ts';
import { TryAgainButton } from '../src/features/board/TryAgainButton.tsx';
import { respondWith, stubApi } from './fetch-stub.ts';
import { renderWithQuery } from './render.tsx';

const TICKET_ID = 7;
const OTHER_TICKET_ID = 8;
const RETRY_ROUTE = `POST /api/tickets/${TICKET_ID}/retry`;
const respondQueued = respondWith({ status: 202, body: { runId: 12 } });

const respondRefused = ({ status, message }: { status: number; message: string }) =>
  respondWith({ status, body: { error: { code: 'invalid_request', message } } });

const renderButton = () => renderWithQuery(<TryAgainButton ticketId={TICKET_ID} />);

const tryAgainButton = () => screen.getByRole('button', { name: 'Try again' });

describe('TryAgainButton', () => {
  it('posts one empty JSON body to the ticket retry path', async () => {
    const fetchStub = stubApi({ [RETRY_ROUTE]: respondQueued });

    renderButton();
    await userEvent.click(tryAgainButton());

    await waitFor(() => expect(fetchStub.callCountOf(RETRY_ROUTE)).toBe(1));

    const [path, init] = fetchStub.mock.calls[0]!;

    expect(path).toBe('/api/tickets/7/retry');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
    expect(init?.body).toBe('{}');
  });

  it('stays disabled while the request is pending, so a second click sends nothing', async () => {
    let releaseResponse = () => {};
    const responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
    const fetchStub = stubApi({
      [RETRY_ROUTE]: async () => {
        await responseGate;

        return respondQueued();
      },
    });

    renderButton();
    await userEvent.click(tryAgainButton());
    await waitFor(() => expect(tryAgainButton()).toBeDisabled());
    await userEvent.click(tryAgainButton());

    expect(fetchStub.callCountOf(RETRY_ROUTE)).toBe(1);

    releaseResponse();

    await waitFor(() => expect(tryAgainButton()).toBeEnabled());
  });

  it('sends one request when two clicks land before the button can render as disabled', async () => {
    const fetchStub = stubApi({ [RETRY_ROUTE]: () => new Promise<Response>(() => undefined) });

    renderButton();
    fireEvent.click(tryAgainButton());
    fireEvent.click(tryAgainButton());

    await waitFor(() => expect(fetchStub.callCountOf(RETRY_ROUTE)).toBeGreaterThan(0));
    await waitFor(() => expect(tryAgainButton()).toBeDisabled());

    expect(fetchStub.callCountOf(RETRY_ROUTE)).toBe(1);
  });

  it('can be used again once a refused retry has been answered', async () => {
    const fetchStub = stubApi({
      [RETRY_ROUTE]: respondRefused({ status: 409, message: 'A run is already active' }),
    });

    renderButton();
    await userEvent.click(tryAgainButton());
    await screen.findByRole('alert');
    await userEvent.click(tryAgainButton());

    await waitFor(() => expect(fetchStub.callCountOf(RETRY_ROUTE)).toBe(2));
  });

  it('marks every board and only that ticket timeline stale once the retry is queued', async () => {
    stubApi({ [RETRY_ROUTE]: respondQueued });

    const { queryClient } = renderButton();
    const keys = {
      allRepos: boardQueryKey({ repoId: null }),
      oneRepo: boardQueryKey({ repoId: 3 }),
      thisTicket: ticketTimelineQueryKey({ ticketId: TICKET_ID }),
      otherTicket: ticketTimelineQueryKey({ ticketId: OTHER_TICKET_ID }),
    };

    Object.values(keys).forEach((queryKey) => queryClient.setQueryData(queryKey, {}));

    await userEvent.click(tryAgainButton());

    const isStale = (queryKey: readonly unknown[]) =>
      queryClient.getQueryState(queryKey)?.isInvalidated;

    await waitFor(() => expect(isStale(keys.thisTicket)).toBe(true));
    expect(isStale(keys.allRepos)).toBe(true);
    expect(isStale(keys.oneRepo)).toBe(true);
    expect(isStale(keys.otherTicket)).toBe(false);
  });

  it.each([
    { status: 409, message: 'A run is already active' },
    { status: 429, message: 'The repo reached its daily run limit' },
  ])('shows the server message when the retry is refused with $status', async (refusal) => {
    stubApi({ [RETRY_ROUTE]: respondRefused(refusal) });

    renderButton();
    await userEvent.click(tryAgainButton());

    const notice = await screen.findByRole('alert');

    expect(notice).toHaveTextContent(refusal.message);
    expect(within(notice).queryByRole('button')).toBeNull();
    expect(tryAgainButton()).toBeEnabled();
  });

  it('keeps the server error text of an unexpected failure off the screen', async () => {
    stubApi({
      [RETRY_ROUTE]: respondWith({
        status: 500,
        body: { error: { code: 'internal', message: 'connect ECONNREFUSED 10.0.0.5:5432' } },
      }),
    });

    renderButton();
    await userEvent.click(tryAgainButton());

    const notice = await screen.findByRole('alert');

    expect(notice).toHaveTextContent('Something went wrong on our side. Try again.');
    expect(notice).not.toHaveTextContent('ECONNREFUSED');
  });

  it('says the API cannot be reached when the request never arrives', async () => {
    stubApi({ [RETRY_ROUTE]: () => Promise.reject(new Error('connection refused')) });

    renderButton();
    await userEvent.click(tryAgainButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Cannot reach the Agent Factory API. Check that it is running and try again.',
    );
  });

  it('treats an answer that breaks the contract as a failure and invalidates nothing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    stubApi({ [RETRY_ROUTE]: respondWith({ status: 202, body: { runId: 'twelve' } }) });

    const { queryClient } = renderButton();
    const boardKey = boardQueryKey({ repoId: null });

    queryClient.setQueryData(boardKey, {});
    await userEvent.click(tryAgainButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(queryClient.getQueryState(boardKey)?.isInvalidated).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      'Response broke its contract',
      expect.objectContaining({ path: '/api/tickets/7/retry' }),
    );
  });
});
