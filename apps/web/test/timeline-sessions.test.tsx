import type { TicketTimeline, TimelineEvent } from '@agent-factory/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, respondWith, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { buildCard, buildEvent, buildRun } from './run-fixtures.ts';

const TICKET_ID = 7;
const TICKET_ROUTE = `GET /api/tickets/${TICKET_ID}`;
const RETRY_ROUTE = `POST /api/tickets/${TICKET_ID}/retry`;
const FIRST_SESSION = 'Agent session 1';
const REPAIR_SESSION = 'Agent session 2: repairing failed checks';

const failedRun = buildRun({ id: 5, status: 'failed', sessionsStarted: 3 });

const buildTimeline = ({
  retryable,
  events = [],
}: {
  retryable: boolean;
  events?: TimelineEvent[];
}): TicketTimeline => ({
  ticket: buildCard({
    id: TICKET_ID,
    stage: 'failed',
    currentRun: failedRun,
    retryable,
  }),
  events,
  runs: [failedRun],
});

const renderTimeline = () => renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);

const timelineItems = async () =>
  within(await screen.findByRole('list', { name: 'Timeline' })).getAllByRole('listitem');

describe('Try again on the ticket page', () => {
  it('sits right after the attempt list when the ticket is retryable', async () => {
    stubApi({ [TICKET_ROUTE]: respondOk({ body: buildTimeline({ retryable: true }) }) });
    renderTimeline();

    const attempts = await screen.findByRole('table', { name: 'Attempts' });
    const button = screen.getByRole('button', { name: 'Try again' });
    const timeline = screen.getByRole('list', { name: 'Timeline' });

    expect(attempts.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(button.compareDocumentPosition(timeline)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is absent when the ticket is not retryable', async () => {
    stubApi({ [TICKET_ROUTE]: respondOk({ body: buildTimeline({ retryable: false }) }) });
    renderTimeline();

    await screen.findByRole('table', { name: 'Attempts' });

    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('queues the retry, then reloads the ticket and drops the button', async () => {
    let timelineLoads = 0;
    const fetchStub = stubApi({
      [TICKET_ROUTE]: () => {
        timelineLoads += 1;

        return respondOk({ body: buildTimeline({ retryable: timelineLoads === 1 }) })();
      },
      [RETRY_ROUTE]: respondWith({ status: 202, body: { runId: 12 } }),
    });

    renderTimeline();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull());
    expect(fetchStub.callCountOf(RETRY_ROUTE)).toBe(1);
    expect(fetchStub.callCountOf(TICKET_ROUTE)).toBe(2);
  });
});

describe('the sessions on the ticket page', () => {
  it('shows the current run sessions in the header', async () => {
    stubApi({ [TICKET_ROUTE]: respondOk({ body: buildTimeline({ retryable: false }) }) });
    renderTimeline();

    const header = (await screen.findByRole('heading', { level: 1 })).closest('header');

    expect(within(header!).getByText('3 of 3 sessions')).toBeVisible();
  });

  it('renders each session start as a divider that shows only its message', async () => {
    const events = [
      buildEvent({ id: 1, message: 'Ticket created from demo/async-utils#12' }),
      buildEvent({
        id: 2,
        type: 'agent_session_started',
        actor: 'worker-a1f3',
        message: FIRST_SESSION,
      }),
      buildEvent({
        id: 3,
        type: 'agent_session_ended',
        actor: 'worker-a1f3',
        message: 'Session 1 ended',
      }),
      buildEvent({
        id: 4,
        type: 'agent_session_started',
        actor: 'worker-a1f3',
        message: REPAIR_SESSION,
      }),
    ];

    stubApi({ [TICKET_ROUTE]: respondOk({ body: buildTimeline({ retryable: false, events }) }) });
    renderTimeline();

    const items = await timelineItems();

    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Ticket created from demo/async-utils#12'),
      FIRST_SESSION,
      expect.stringContaining('Session 1 ended'),
      REPAIR_SESSION,
    ]);

    const dividers = [items[1]!, items[3]!];

    dividers.forEach((divider) => {
      expect(divider.querySelector('time')).toBeNull();
      expect(divider.querySelector('[data-kind]')).toBeNull();
    });
    expect(items[2]!.querySelector('time')).not.toBeNull();
  });

  it('keeps the SIMULATED label on a divider the server marked simulated', async () => {
    const events = [
      buildEvent({ id: 1, type: 'agent_session_started', message: FIRST_SESSION, simulated: true }),
    ];

    stubApi({ [TICKET_ROUTE]: respondOk({ body: buildTimeline({ retryable: false, events }) }) });
    renderTimeline();

    const [divider] = await timelineItems();

    expect(within(divider!).getByText('SIMULATED')).toBeVisible();
  });
});
