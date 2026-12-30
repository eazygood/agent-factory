import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TicketCard } from '../src/features/board/TicketCard.tsx';
import { renderInRouter } from './render.tsx';
import { buildCard } from './run-fixtures.ts';
import { renderTable, rowOf } from './ticket-table-fixtures.tsx';

const NOW = Date.parse('2026-11-30T07:32:00.000Z');
const BADGE_TEXT = 'Checks failed';

describe('the failed checks badge', () => {
  it('shows on a card whose checks failed', async () => {
    renderInRouter(
      <TicketCard card={buildCard({ stage: 'review', hasFailedChecks: true })} now={NOW} />,
    );

    expect(await screen.findByText(BADGE_TEXT)).toBeVisible();
  });

  it('shows nothing on a card whose checks did not fail', async () => {
    renderInRouter(<TicketCard card={buildCard({ stage: 'review' })} now={NOW} />);

    await screen.findByRole('link');

    expect(screen.queryByText(BADGE_TEXT)).toBeNull();
  });

  it('shows in the table on the failing row only', async () => {
    renderTable({
      tickets: [
        buildCard({ id: 1, title: 'Failing ticket', stage: 'review', hasFailedChecks: true }),
        buildCard({ id: 2, title: 'Green ticket', stage: 'review' }),
      ],
    });

    expect(within(await rowOf({ title: 'Failing ticket' })).getByText(BADGE_TEXT)).toBeVisible();
    expect(within(await rowOf({ title: 'Green ticket' })).queryByText(BADGE_TEXT)).toBeNull();
  });
});
