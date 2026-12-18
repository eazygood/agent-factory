import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TicketCard } from '../src/features/board/TicketCard.tsx';
import { renderInRouter } from './render.tsx';
import { PULL_REQUEST_URL, buildCard, buildRun } from './run-fixtures.ts';
import { buildRunUsage, buildUsageTotal } from './usage-fixtures.ts';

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

const failedRetryableCard = (overrides: Partial<ReturnType<typeof buildCard>> = {}) =>
  buildCard({
    stage: 'failed',
    retryable: true,
    currentRun: buildRun({ status: 'failed', sessionsStarted: 3 }),
    ...overrides,
  });

describe('Try again on a ticket card', () => {
  it('shows the button and the sessions line on a failed, retryable ticket', async () => {
    renderCard(failedRetryableCard());

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    expect(await cardLink()).toHaveTextContent('3 of 3 sessions');
  });

  it('sits beside the card link, never inside it', async () => {
    renderCard(failedRetryableCard());

    const button = await screen.findByRole('button', { name: 'Try again' });

    expect((await cardLink()).contains(button)).toBe(false);
  });

  it('shows no button on a failed ticket that is not retryable', async () => {
    renderCard(failedRetryableCard({ retryable: false }));

    await cardLink();

    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(await cardLink()).toHaveTextContent('3 of 3 sessions');
  });

  it.each(['queued', 'in_progress', 'review', 'done'] as const)(
    'shows no button on a %s ticket even when the server calls it retryable',
    async (stage) => {
      renderCard(failedRetryableCard({ stage }));

      await cardLink();

      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    },
  );
});

describe('the sessions line on a ticket card', () => {
  it('counts the sessions the current run has started, out of the most it may start', async () => {
    renderCard(buildCard({ currentRun: buildRun({ sessionsStarted: 2 }) }));

    expect(await cardLink()).toHaveTextContent('2 of 3 sessions');
  });

  it('shows nothing before the run has started a session', async () => {
    renderCard(buildCard({ currentRun: buildRun({ sessionsStarted: 0 }) }));

    expect(await cardLink()).not.toHaveTextContent('sessions');
  });

  it('shows nothing on a card with no run', async () => {
    renderCard(buildCard({ currentRun: null, stage: 'queued' }));

    expect(await cardLink()).not.toHaveTextContent('sessions');
  });
});

const FAILURE_REASON = "The repository's monthly budget is used up";

const eventSaying = (message: string) => ({
  type: 'run_finished' as const,
  message,
  simulated: false,
  createdAt: '2026-11-30T07:31:06.000Z',
});

describe('the reason a ticket stopped, on a ticket card', () => {
  it('shows a failed card its reason in the failure style', async () => {
    renderCard(failedRetryableCard({ latestEvent: eventSaying(FAILURE_REASON) }));

    await cardLink();

    expect(screen.getByText(FAILURE_REASON)).toHaveAttribute('data-stage', 'failed');
  });

  it.each(['queued', 'in_progress', 'review', 'done'] as const)(
    'leaves the latest event of a %s card in the plain style',
    async (stage) => {
      renderCard(buildCard({ stage, latestEvent: eventSaying('Run queued') }));

      await cardLink();

      expect(screen.getByText('Run queued')).toHaveAttribute('data-stage', stage);
      expect(screen.getByText('Run queued')).not.toHaveAttribute('data-stage', 'failed');
    },
  );
});

describe('the run cap meter on a ticket card', () => {
  it("shows the current run's spend against its cap under the usage line", async () => {
    renderCard(
      buildCard({
        usageTotal: buildUsageTotal({ costUsd: 5 }),
        currentRun: buildRun({
          runCapUsd: 2,
          usage: buildRunUsage({ costUsd: 0.43 }),
        }),
      }),
    );

    const link = await cardLink();

    expect(link).toHaveTextContent('$5.00');
    expect(link).toHaveTextContent('$0.43 of $2.00 this run');
  });

  it('shows no meter on a card whose run has no cap', async () => {
    renderCard(buildCard({ currentRun: buildRun({ runCapUsd: null }) }));

    expect(await cardLink()).not.toHaveTextContent('this run');
  });
});
