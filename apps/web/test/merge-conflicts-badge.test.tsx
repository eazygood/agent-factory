import type { TicketTimeline } from '@agent-factory/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TicketCard } from '../src/features/board/TicketCard.tsx';
import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { PULL_REQUEST_URL, buildCard, buildRun } from './run-fixtures.ts';
import { renderTable, rowOf } from './ticket-table-fixtures.tsx';

const NOW = Date.parse('2026-11-30T07:32:00.000Z');
const BADGE_TEXT = 'Merge conflicts';
const CONFLICT_MESSAGE = 'The pull request has merge conflicts';
const TICKET_ID = 7;

const reviewCard = ({ hasMergeConflicts }: { hasMergeConflicts: boolean }) =>
  buildCard({
    stage: 'review',
    hasMergeConflicts,
    currentRun: buildRun({ pullRequestUrl: PULL_REQUEST_URL }),
    latestEvent: {
      type: 'pull_request_conflicted',
      message: CONFLICT_MESSAGE,
      createdAt: '2026-11-30T07:31:06.000Z',
      simulated: false,
    },
  });

const renderCard = ({ hasMergeConflicts }: { hasMergeConflicts: boolean }) =>
  renderInRouter(<TicketCard card={reviewCard({ hasMergeConflicts })} now={NOW} />);

const cardLink = () => screen.findByRole('link', { name: /Preserve input order in mapLimit/ });

describe('the merge conflicts badge on a ticket card', () => {
  it('shows beside the repo chip inside the card, with the fixed message as the status line', async () => {
    renderCard({ hasMergeConflicts: true });

    const link = await cardLink();

    expect(within(link).getByText(BADGE_TEXT)).toBeVisible();
    expect(link).toHaveTextContent(CONFLICT_MESSAGE);
  });

  it('keeps the pull request chip as the only extra link', async () => {
    renderCard({ hasMergeConflicts: true });

    await cardLink();

    expect(screen.getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('link', { name: /open the pull request/i })).toHaveAttribute(
      'href',
      PULL_REQUEST_URL,
    );
  });

  it('shows nothing when the pull request does not conflict', async () => {
    renderCard({ hasMergeConflicts: false });

    await cardLink();

    expect(screen.queryByText(BADGE_TEXT)).toBeNull();
  });
});

describe('the merge conflicts badge in the ticket table', () => {
  it('shows in the stage cell of a conflicting ticket and on no other row', async () => {
    renderTable({
      tickets: [
        buildCard({ id: 1, title: 'Conflicting ticket', stage: 'review', hasMergeConflicts: true }),
        buildCard({ id: 2, title: 'Clean ticket', stage: 'review', hasMergeConflicts: false }),
      ],
    });

    expect(
      within(await rowOf({ title: 'Conflicting ticket' })).getByText(BADGE_TEXT),
    ).toBeVisible();
    expect(within(await rowOf({ title: 'Clean ticket' })).queryByText(BADGE_TEXT)).toBeNull();
  });
});

const timelineOf = ({ hasMergeConflicts }: { hasMergeConflicts: boolean }): TicketTimeline => {
  const {
    id,
    repo,
    issueNumber,
    title,
    stage,
    currentRun,
    usageTotal,
    retryable,
    stoppable,
    updatedAt,
  } = reviewCard({ hasMergeConflicts });

  return {
    ticket: {
      id,
      repo,
      issueNumber,
      title,
      stage,
      currentRun,
      usageTotal,
      retryable,
      stoppable,
      closable: false,
      hasMergeConflicts,
      hasFailedChecks: false,
      conflictsResolvable: false,
      checksFixable: false,
      updatedAt,
    },
    events: [],
    runs: [],
  };
};

const renderTimeline = ({ hasMergeConflicts }: { hasMergeConflicts: boolean }) => {
  stubApi({
    [`GET /api/tickets/${TICKET_ID}`]: respondOk({ body: timelineOf({ hasMergeConflicts }) }),
  });

  return renderInRouter(<TimelineScreen ticketId={TICKET_ID} />);
};

describe('the merge conflicts badge on the ticket page', () => {
  it('shows in the header next to the stage', async () => {
    renderTimeline({ hasMergeConflicts: true });

    await screen.findByRole('heading', { level: 1 });

    expect(screen.getByText(BADGE_TEXT)).toBeVisible();
  });

  it('shows nothing when the pull request does not conflict', async () => {
    renderTimeline({ hasMergeConflicts: false });

    await screen.findByRole('heading', { level: 1 });

    expect(screen.queryByText(BADGE_TEXT)).toBeNull();
  });
});
