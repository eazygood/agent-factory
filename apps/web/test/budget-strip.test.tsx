import type { RepoList } from '@agent-factory/contracts';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { BoardScreen } from '../src/features/board/BoardScreen.tsx';
import { BudgetStrip } from '../src/features/board/BudgetStrip.tsx';
import { respondOk, respondWith, stubApi } from './fetch-stub.ts';
import { renderInRouter, renderWithQuery } from './render.tsx';
import { buildRepoBudget, buildRepoView } from './repo-fixtures.ts';
import { buildCard } from './run-fixtures.ts';

const MID_MONTH = buildRepoView();
const USED_UP = buildRepoView({
  id: 2,
  githubId: 102,
  name: 'billing-api',
  budget: buildRepoBudget({ spentUsd: 25, usedUp: true }),
});

const reposOf = ({ repos }: RepoList): RepoList => ({ repos });

const rowOf = ({ name }: { name: string }) => screen.getByText(name).closest('li')!;

describe('the budget strip', () => {
  it('shows one row per repo with its spend', async () => {
    stubApi({ 'GET /api/repos': respondOk({ body: reposOf({ repos: [MID_MONTH, USED_UP] }) }) });
    renderWithQuery(<BudgetStrip />);

    expect(await screen.findByText('demo/async-utils')).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(within(rowOf({ name: 'demo/async-utils' })).getByText('$3.20 of $25.00')).toBeVisible();
    expect(
      within(rowOf({ name: 'demo/billing-api' })).getByText('$25.00 of $25.00 · used up'),
    ).toBeVisible();
  });

  it('gives each row a bar that reads normal, near or used', async () => {
    const nearLimit = buildRepoView({
      id: 3,
      githubId: 103,
      name: 'web-app',
      budget: buildRepoBudget({ spentUsd: 21 }),
    });

    stubApi({
      'GET /api/repos': respondOk({ body: reposOf({ repos: [MID_MONTH, nearLimit, USED_UP] }) }),
    });
    renderWithQuery(<BudgetStrip />);
    await screen.findByText('demo/async-utils');

    const levelOf = ({ name }: { name: string }) =>
      within(rowOf({ name })).getByRole('meter').getAttribute('data-level');

    expect(levelOf({ name: 'demo/async-utils' })).toBe('normal');
    expect(levelOf({ name: 'demo/web-app' })).toBe('near');
    expect(levelOf({ name: 'demo/billing-api' })).toBe('used');
  });

  it("names each row's bar after its repo, so a screen reader can tell them apart", async () => {
    stubApi({ 'GET /api/repos': respondOk({ body: reposOf({ repos: [MID_MONTH, USED_UP] }) }) });
    renderWithQuery(<BudgetStrip />);
    await screen.findByText('demo/async-utils');

    const names = screen.getAllByRole('meter').map((meter) => meter.getAttribute('aria-label'));

    expect(names).toEqual([
      "Share of demo/async-utils's monthly budget used",
      "Share of demo/billing-api's monthly budget used",
    ]);
  });

  it('caps the bar at full when the spend is past a budget that was lowered afterwards', async () => {
    const overspent = buildRepoView({
      budget: buildRepoBudget({ monthlyBudgetUsd: 10, spentUsd: 14, usedUp: true }),
    });

    stubApi({ 'GET /api/repos': respondOk({ body: reposOf({ repos: [overspent] }) }) });
    renderWithQuery(<BudgetStrip />);

    const row = (await screen.findByText('$14.00 of $10.00 · used up')).closest('li')!;

    expect(within(row).getByRole('meter')).toHaveAttribute('data-level', 'used');
    expect(within(row).getByRole('meter').firstElementChild).toHaveStyle({ width: '100%' });
  });

  it('shows the used-up bar for a month that cannot start another session, even below the budget', async () => {
    const almostOut = buildRepoView({
      budget: buildRepoBudget({ spentUsd: 24.9, reservedUsd: 0.05, usedUp: true }),
    });

    stubApi({ 'GET /api/repos': respondOk({ body: reposOf({ repos: [almostOut] }) }) });
    renderWithQuery(<BudgetStrip />);

    const row = (await screen.findByText('$24.90 of $25.00 · used up')).closest('li')!;

    expect(within(row).getByRole('meter')).toHaveAttribute('data-level', 'used');
  });

  it('says it is loading before the repos arrive', () => {
    stubApi({ 'GET /api/repos': () => new Promise<Response>(() => undefined) });
    renderWithQuery(<BudgetStrip />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading budgets…');
  });

  it('says there is nothing to show when no repo is connected', async () => {
    stubApi({ 'GET /api/repos': respondOk({ body: reposOf({ repos: [] }) }) });
    renderWithQuery(<BudgetStrip />);

    expect(
      await screen.findByText('No repositories yet, so there are no budgets to show.'),
    ).toBeVisible();
    expect(screen.queryByRole('listitem')).toBeNull();
  });
});

describe('the budget strip on the board', () => {
  const BOARD = { tickets: [buildCard({ title: 'Preserve input order in mapLimit' })] };

  it('shows its own error and leaves the board alone', async () => {
    stubApi({
      'GET /api/repos': respondWith({
        status: 500,
        body: { error: { code: 'internal', message: 'boom' } },
      }),
      'GET /api/tickets': respondOk({ body: BOARD }),
    });
    renderInRouter(<BoardScreen repoId={null} onSelectRepo={() => undefined} view="board" />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Repository budgets could not be loaded.',
    );
    expect(
      await screen.findByRole('link', { name: /Preserve input order in mapLimit/ }),
    ).toBeVisible();
  });

  it('shows every repo whatever the repository filter says, with one repos request', async () => {
    const fetchStub = stubApi({
      'GET /api/repos': respondOk({ body: reposOf({ repos: [MID_MONTH, USED_UP] }) }),
      'GET /api/tickets?repoId=1': respondOk({ body: BOARD }),
    });

    renderInRouter(<BoardScreen repoId={1} onSelectRepo={() => undefined} view="board" />);

    const strip = await screen.findByRole('region', { name: 'Repository budgets' });

    expect(await within(strip).findAllByRole('listitem')).toHaveLength(2);
    await screen.findByRole('link', { name: /Preserve input order in mapLimit/ });
    expect(fetchStub.callCountOf('GET /api/repos')).toBe(1);
  });

  it('sits above the columns', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: reposOf({ repos: [MID_MONTH] }) }),
      'GET /api/tickets': respondOk({ body: BOARD }),
    });
    renderInRouter(<BoardScreen repoId={null} onSelectRepo={() => undefined} view="board" />);

    const strip = await screen.findByRole('region', { name: 'Repository budgets' });
    const firstColumn = await screen.findByRole('region', { name: 'Queued column' });

    expect(
      strip.compareDocumentPosition(firstColumn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
