import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, respondWith, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { TICKET_ID, TIMELINE } from './timeline-fixtures.ts';

const TICKET_PATH = `GET /api/tickets/${TICKET_ID}`;
const FIX_ROUTE = `POST /api/tickets/${TICKET_ID}/fix-checks`;

const timelineWith = ({ checksFixable }: { checksFixable: boolean }) => ({
  ...TIMELINE,
  ticket: { ...TIMELINE.ticket, checksFixable },
});

const renderTimeline = () => renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);

const fixButton = () => screen.findByRole('button', { name: 'Check and fix tests' });

describe('Check and fix tests button', () => {
  it('is shown when the ticket failed checks are fixable', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: timelineWith({ checksFixable: true }) }) });
    renderTimeline();

    expect(await fixButton()).toBeEnabled();
  });

  it('is hidden when they are not', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: timelineWith({ checksFixable: false }) }) });
    renderTimeline();

    await screen.findByRole('list', { name: 'Timeline' });

    expect(screen.queryByRole('button', { name: 'Check and fix tests' })).toBeNull();
  });

  it('posts to the fix-checks path to queue a run', async () => {
    const fetchStub = stubApi({
      [TICKET_PATH]: respondOk({ body: timelineWith({ checksFixable: true }) }),
      [FIX_ROUTE]: respondWith({ status: 202, body: { runId: 12 } }),
    });

    renderTimeline();
    await userEvent.click(await fixButton());

    await waitFor(() => expect(fetchStub.callCountOf(FIX_ROUTE)).toBe(1));
  });

  it('shows the message when the server refuses', async () => {
    stubApi({
      [TICKET_PATH]: respondOk({ body: timelineWith({ checksFixable: true }) }),
      [FIX_ROUTE]: respondWith({
        status: 409,
        body: { error: { code: 'invalid_request', message: 'A run is already active' } },
      }),
    });
    renderTimeline();
    await userEvent.click(await fixButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('A run is already active');
    expect(await fixButton()).toBeEnabled();
  });
});
