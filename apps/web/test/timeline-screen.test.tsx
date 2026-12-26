import type { TicketTimeline } from '@agent-factory/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TIMELINE_POLL_INTERVAL_MS } from '../src/api/poll-intervals.ts';

import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, respondWith, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { buildEvent, buildRun } from './run-fixtures.ts';

const TICKET_ID = 7;
const POLL_INTERVALS_WAITED = 3;

const TIMELINE: TicketTimeline = {
  ticket: {
    id: TICKET_ID,
    repo: { id: 1, owner: 'demo', name: 'async-utils' },
    issueNumber: 12,
    title: 'Preserve input order in mapLimit',
    stage: 'in_progress',
    currentRun: buildRun({ workerId: 'worker-a1f3', agent: 'simulated', simulated: true }),
    usageTotal: null,
    retryable: false,
    stoppable: false,
    hasMergeConflicts: false,
    updatedAt: '2026-11-30T07:31:06.000Z',
  },
  events: [
    buildEvent({ id: 1, message: 'Ticket created from demo/async-utils#12' }),
    buildEvent({ id: 2, type: 'run_queued', message: 'Run queued' }),
    buildEvent({
      id: 3,
      type: 'duplicate_ignored',
      message: 'Duplicate submission of demo/async-utils#12 ignored',
    }),
    buildEvent({
      id: 4,
      type: 'run_claimed',
      actor: 'worker-a1f3',
      message: 'Claimed by worker-a1f3',
    }),
    buildEvent({
      id: 5,
      type: 'file_inspected',
      actor: 'worker-a1f3',
      message: 'Inspected src/map-limit.ts',
      simulated: true,
    }),
  ],
  runs: [],
};

const TICKET_PATH = `GET /api/tickets/${TICKET_ID}`;

const renderTimeline = () => renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);

const timelineItems = async () =>
  within(await screen.findByRole('list', { name: 'Timeline' })).getAllByRole('listitem');

describe('TimelineScreen', () => {
  it('lists events oldest first with time, actor and message', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: TIMELINE }) });
    renderTimeline();

    const items = await timelineItems();

    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Ticket created from demo/async-utils#12'),
      expect.stringContaining('Run queued'),
      expect.stringContaining('Duplicate submission of demo/async-utils#12 ignored'),
      expect.stringContaining('Claimed by worker-a1f3'),
      expect.stringContaining('Inspected src/map-limit.ts'),
    ]);
    expect(items[4]).toHaveTextContent('worker-a1f3');
    expect(items[4]).toHaveTextContent(/\d\d:\d\d:\d\d/);
  });

  it('marks simulated events grey with a SIMULATED badge and real ones blue', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: TIMELINE }) });
    renderTimeline();

    const items = await timelineItems();

    expect(
      items.map((item) => item.querySelector('[data-kind]')?.getAttribute('data-kind')),
    ).toEqual(['real', 'real', 'real', 'real', 'simulated']);
    expect(screen.getAllByText('SIMULATED')).toHaveLength(1);
  });

  it('shows repo, issue, title, stage and worker in the header', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: TIMELINE }) });
    renderTimeline();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Preserve input order in mapLimit' }),
    ).toBeVisible();
    expect(screen.getByText('demo/async-utils')).toBeVisible();
    expect(screen.getByText('#12')).toBeVisible();
    expect(screen.getByText('In progress')).toBeVisible();
    expect(screen.getByText('Run #3 · worker-a1f3')).toBeVisible();
    expect(screen.getByRole('link', { name: '← Board' })).toHaveAttribute('href', '/');
  });

  it('shows unassigned in the header when the run has no worker yet', async () => {
    const queued: TicketTimeline = {
      ...TIMELINE,
      ticket: {
        ...TIMELINE.ticket,
        stage: 'queued',
        currentRun: buildRun({ status: 'queued', workerId: null, agent: null }),
      },
    };

    stubApi({ [TICKET_PATH]: respondOk({ body: queued }) });
    renderTimeline();

    expect(await screen.findByText('Run #3 · unassigned')).toBeVisible();
  });

  it('shows Ticket not found with a way back on 404', async () => {
    stubApi({
      [TICKET_PATH]: respondWith({
        status: 404,
        body: { error: { code: 'not_found', message: 'No such ticket' } },
      }),
    });
    renderTimeline();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ticket not found' }),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to the board' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not poll a ticket that was not found', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      const fetchStub = stubApi({
        [TICKET_PATH]: respondWith({
          status: 404,
          body: { error: { code: 'not_found', message: 'No such ticket' } },
        }),
      });

      renderTimeline();
      await screen.findByRole('heading', { level: 1, name: 'Ticket not found' });
      await vi.advanceTimersByTimeAsync(TIMELINE_POLL_INTERVAL_MS * POLL_INTERVALS_WAITED);

      expect(fetchStub.callCountOf(TICKET_PATH)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows an error notice when the API is unreachable', async () => {
    stubApi({ [TICKET_PATH]: () => Promise.reject(new Error('connection refused')) });
    renderTimeline();

    expect(await screen.findByRole('alert')).toBeVisible();
  });

  it('puts the issue number and title in the tab title, and restores it on leaving', async () => {
    document.title = 'Agent Factory';
    stubApi({ [TICKET_PATH]: respondOk({ body: TIMELINE }) });
    const { unmount } = renderTimeline();

    await screen.findByRole('list', { name: 'Timeline' });
    expect(document.title).toBe('#12 Preserve input order in mapLimit · Agent Factory');

    unmount();
    expect(document.title).toBe('Agent Factory');
  });

  it('keeps the plain tab title when the ticket is not found', async () => {
    document.title = 'Agent Factory';
    stubApi({
      [TICKET_PATH]: respondWith({
        status: 404,
        body: { error: { code: 'not_found', message: 'No such ticket' } },
      }),
    });
    renderTimeline();

    await screen.findByRole('heading', { level: 1, name: 'Ticket not found' });
    expect(document.title).toBe('Agent Factory');
  });

  it('shows a loading status before the timeline arrives', async () => {
    stubApi({ [TICKET_PATH]: respondOk({ body: TIMELINE }) });
    renderTimeline();

    expect(await screen.findByRole('status')).toHaveTextContent('Loading ticket…');
  });
});
