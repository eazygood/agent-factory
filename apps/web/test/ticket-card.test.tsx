import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TicketCard } from '../src/features/board/TicketCard.tsx';
import { renderInRouter } from './render.tsx';
import { PULL_REQUEST_URL, buildCard, buildRun } from './run-fixtures.ts';
import { buildUsageTotal } from './usage-fixtures.ts';

const NOW = Date.parse('2026-11-30T07:32:00.000Z');

const renderCard = (card: ReturnType<typeof buildCard>) =>
  renderInRouter(<TicketCard card={card} now={NOW} />);

const cardLink = () => screen.findByRole('link', { name: /Preserve input order in mapLimit/ });

describe('the pull request link on a ticket card', () => {
  it('opens the pull request in a new tab when the run has one', async () => {
    renderCard(buildCard({ currentRun: buildRun({ pullRequestUrl: PULL_REQUEST_URL }) }));

    const link = await screen.findByRole('link', { name: /pull request/i });

    expect(link).toHaveAttribute('href', PULL_REQUEST_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('sits beside the card link, never inside it', async () => {
    renderCard(buildCard({ currentRun: buildRun({ pullRequestUrl: PULL_REQUEST_URL }) }));

    const prLink = await screen.findByRole('link', { name: /pull request/i });

    expect((await cardLink()).contains(prLink)).toBe(false);
    expect(prLink.closest('a')).toBe(prLink);
  });

  it('leaves the card link pointing at the ticket', async () => {
    renderCard(buildCard({ currentRun: buildRun({ pullRequestUrl: PULL_REQUEST_URL }) }));

    expect(await cardLink()).toHaveAttribute('href', '/tickets/7');
    expect(await cardLink()).toHaveTextContent('demo/async-utils');
  });

  it('adds no link when the run has no pull request', async () => {
    renderCard(buildCard({ currentRun: buildRun({ pullRequestUrl: null }) }));

    await cardLink();

    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('adds no link to a card with no run', async () => {
    renderCard(buildCard({ currentRun: null, stage: 'queued' }));

    await cardLink();

    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});

describe('the usage line on a ticket card', () => {
  it('shows the ticket usage as one line', async () => {
    renderCard(buildCard({ usageTotal: buildUsageTotal() }));

    expect(await cardLink()).toHaveTextContent('48K tokens · $1.34');
  });

  it('null usageTotal renders nothing on the card', async () => {
    renderCard(buildCard({ usageTotal: null }));

    const link = await cardLink();

    expect(link).not.toHaveTextContent(/tokens|cost unknown|running/);
    expect(link).not.toHaveTextContent('$');
  });
});
