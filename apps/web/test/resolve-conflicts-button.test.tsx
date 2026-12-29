import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, respondWith, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { TICKET_ID, TIMELINE } from './timeline-fixtures.ts';

const TICKET_PATH = `GET /api/tickets/${TICKET_ID}`;
const RESOLVE_ROUTE = `POST /api/tickets/${TICKET_ID}/resolve-conflicts`;

const timelineWith = ({ conflictsResolvable }: { conflictsResolvable: boolean }) => ({
  ...TIMELINE,
  ticket: { ...TIMELINE.ticket, conflictsResolvable },
});

const renderTimeline = () => renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);

const resolveButton = () => screen.findByRole('button', { name: 'Resolve conflicts' });

describe('Resolve conflicts button', () => {
  it('is shown when the ticket conflicts are resolvable', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: timelineWith({ conflictsResolvable: true }) }) });
    renderTimeline();

    expect(await resolveButton()).toBeEnabled();
  });

  it('is hidden when they are not', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: timelineWith({ conflictsResolvable: false }) }) });
    renderTimeline();

    await screen.findByRole('list', { name: 'Timeline' });

    expect(screen.queryByRole('button', { name: 'Resolve conflicts' })).toBeNull();
  });

  it('posts to the resolve-conflicts path to queue a run', async () => {
    const fetchStub = stubApi({
      [TICKET_PATH]: respondOk({ body: timelineWith({ conflictsResolvable: true }) }),
      [RESOLVE_ROUTE]: respondWith({ status: 202, body: { runId: 12 } }),
    });

    renderTimeline();
    await userEvent.click(await resolveButton());

    await waitFor(() => expect(fetchStub.callCountOf(RESOLVE_ROUTE)).toBe(1));
  });

  it('shows the message when the server refuses', async () => {
    stubApi({
      [TICKET_PATH]: respondOk({ body: timelineWith({ conflictsResolvable: true }) }),
      [RESOLVE_ROUTE]: respondWith({
        status: 409,
        body: { error: { code: 'invalid_request', message: 'A run is already active' } },
      }),
    });
    renderTimeline();
    await userEvent.click(await resolveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('A run is already active');
    expect(await resolveButton()).toBeEnabled();
  });
});
