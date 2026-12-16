import type { RunSummary, TicketTimeline } from '@agent-factory/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { buildCard, buildRun } from './run-fixtures.ts';
import { buildRunUsage, buildUsageTotal } from './usage-fixtures.ts';

const TICKET_ID = 7;

const buildTimeline = ({
  runs,
  usageTotal,
}: {
  runs: RunSummary[];
  usageTotal: TicketTimeline['ticket']['usageTotal'];
}): TicketTimeline => ({
  ticket: buildCard({ id: TICKET_ID, currentRun: runs[0] ?? null, usageTotal }),
  events: [],
  runs,
});

const renderTimeline = ({ timeline }: { timeline: TicketTimeline }) => {
  stubApi({ [`GET /api/tickets/${TICKET_ID}`]: respondOk({ body: timeline }) });

  return renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);
};

describe('the attempts on the timeline screen', () => {
  it('lists every attempt, newest first, below the header', async () => {
    const runs = [
      buildRun({ id: 5, usage: buildRunUsage({ state: 'live' }) }),
      buildRun({ id: 3, status: 'failed', usage: null }),
    ];

    renderTimeline({
      timeline: buildTimeline({ runs, usageTotal: buildUsageTotal({ live: true }) }),
    });

    const table = await screen.findByRole('table', { name: 'Attempts' });
    const [, ...rows] = within(table).getAllByRole('row');

    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'Run #5',
      'Run #3',
    ]);
    expect(within(rows[1]!).getByText('No usage yet')).toBeVisible();
  });

  it('shows the ticket total in the header', async () => {
    const usageTotal = buildUsageTotal({ atLeast: true });

    renderTimeline({ timeline: buildTimeline({ runs: [buildRun({ usage: null })], usageTotal }) });

    const header = (await screen.findByRole('heading', { level: 1 })).closest('header');

    expect(within(header!).getByText('≥ 48K tokens · ≥ $1.34')).toBeVisible();
  });

  it('shows no usage line in the header when the ticket has none', async () => {
    renderTimeline({ timeline: buildTimeline({ runs: [], usageTotal: null }) });

    const header = (await screen.findByRole('heading', { level: 1 })).closest('header');

    expect(within(header!).queryByText(/tokens/)).toBeNull();
  });

  it('shows the empty state when the ticket has no attempts', async () => {
    renderTimeline({ timeline: buildTimeline({ runs: [], usageTotal: null }) });

    expect(await screen.findByText('No attempts yet.')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
