import type { RepoList } from '@agent-factory/contracts';
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BOARD_POLL_INTERVAL_MS } from '../src/api/poll-intervals.ts';
import { BudgetStrip } from '../src/features/board/BudgetStrip.tsx';
import { respondOk, respondWith, stubApi } from './fetch-stub.ts';
import { renderWithQuery } from './render.tsx';
import { buildRepoBudget, buildRepoView } from './repo-fixtures.ts';

const reposWith = ({ budget }: { budget: ReturnType<typeof buildRepoBudget> }): RepoList => ({
  repos: [buildRepoView({ budget })],
});

const waitOnePollInterval = () => vi.advanceTimersByTimeAsync(BOARD_POLL_INTERVAL_MS);

describe('the budget strip while the board polls', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a changed spend and the used-up note after one poll interval, without a reload', async () => {
    let answer = respondOk({ body: reposWith({ budget: buildRepoBudget({ spentUsd: 3.2 }) }) });
    const fetchStub = stubApi({ 'GET /api/repos': () => answer() });

    renderWithQuery(<BudgetStrip />);

    expect(await screen.findByText('$3.20 of $25.00')).toBeVisible();

    answer = respondOk({
      body: reposWith({ budget: buildRepoBudget({ spentUsd: 25, usedUp: true }) }),
    });
    await waitOnePollInterval();

    expect(await screen.findByText('$25.00 of $25.00 · used up')).toBeVisible();
    expect(screen.queryByText('$3.20 of $25.00')).toBeNull();
    expect(fetchStub.callCountOf('GET /api/repos')).toBe(2);
  });

  it('recovers from a failed first load on the next poll', async () => {
    let answer = respondWith({
      status: 500,
      body: { error: { code: 'internal', message: 'boom' } },
    });

    stubApi({ 'GET /api/repos': () => answer() });

    renderWithQuery(<BudgetStrip />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Repository budgets could not be loaded.',
    );

    answer = respondOk({ body: reposWith({ budget: buildRepoBudget() }) });
    await waitOnePollInterval();

    expect(await screen.findByText('$3.20 of $25.00')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
