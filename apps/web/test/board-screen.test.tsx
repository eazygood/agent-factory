import type { Board, RepoList, TicketCard } from '@agent-factory/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { BoardScreen } from '../src/features/board/BoardScreen.tsx';
import { respondOk, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { buildRepoView } from './repo-fixtures.ts';
import { buildRun } from './run-fixtures.ts';

const REPOS: RepoList = {
  repos: [buildRepoView(), buildRepoView({ id: 2, githubId: 102, name: 'billing-api' })],
};

const buildCard = (overrides: Partial<TicketCard>): TicketCard => ({
  id: 1,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: 1,
  title: 'A ticket',
  stage: 'queued',
  currentRun: null,
  latestEvent: null,
  usageTotal: null,
  retryable: false,
  stoppable: false,
  closable: false,
  hasMergeConflicts: false,
  hasFailedChecks: false,
  conflictsResolvable: false,
  checksFixable: false,
  updatedAt: new Date().toISOString(),
  ...overrides,
});

const QUEUED = buildCard({
  id: 7,
  issueNumber: 13,
  title: 'Retry helper swallows errors',
  latestEvent: {
    type: 'run_queued',
    message: 'Run queued',
    simulated: false,
    createdAt: new Date().toISOString(),
  },
});

const SIMULATED_RUNNING = buildCard({
  id: 8,
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  stage: 'in_progress',
  currentRun: buildRun({ workerId: 'worker-a1f3', agent: 'simulated', simulated: true }),
  latestEvent: {
    type: 'file_inspected',
    message: 'Inspected src/map-limit.ts',
    simulated: true,
    createdAt: new Date().toISOString(),
  },
});

const boardOf = ({ tickets }: { tickets: TicketCard[] }): Board => ({ tickets });

const stubBoard = ({ tickets }: { tickets: TicketCard[] }) =>
  stubApi({
    'GET /api/repos': respondOk({ body: REPOS }),
    'GET /api/tickets': respondOk({ body: boardOf({ tickets }) }),
  });

const renderBoard = ({ repoId = null }: { repoId?: number | null } = {}) => {
  const onSelectRepo = vi.fn();

  renderInRouter(<BoardScreen repoId={repoId} onSelectRepo={onSelectRepo} view="board" />);

  return { onSelectRepo };
};

const cardLink = ({ name }: { name: RegExp }) => screen.findByRole('link', { name });

describe('BoardScreen', () => {
  it('puts each card in its stage column with counts', async () => {
    stubBoard({ tickets: [QUEUED, SIMULATED_RUNNING] });
    renderBoard();

    expect(await screen.findByRole('region', { name: 'Queued column' })).toHaveTextContent(
      'Queued · 1',
    );
    expect(
      within(screen.getByRole('region', { name: 'In progress column' })).getByText(
        '#12 Preserve input order in mapLimit',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Done column' })).toHaveTextContent('Nothing here');
  });

  it('shows repo, worker, latest action and a SIMULATED badge on a simulated run', async () => {
    stubBoard({ tickets: [SIMULATED_RUNNING] });
    renderBoard();

    const card = await cardLink({ name: /Preserve input order/ });

    expect(card).toHaveTextContent('demo/async-utils');
    expect(card).toHaveTextContent('worker-a1f3');
    expect(card).toHaveTextContent('Inspected src/map-limit.ts');
    expect(card).toHaveTextContent('SIMULATED');
  });

  it('shows unassigned and no badge on a queued card', async () => {
    stubBoard({ tickets: [QUEUED] });
    renderBoard();

    const card = await cardLink({ name: /Retry helper/ });

    expect(card).toHaveTextContent('unassigned');
    expect(within(card).queryByText('SIMULATED')).toBeNull();
  });

  it('keeps the SIMULATED badge when the latest action is a real duplicate line', async () => {
    const duplicate = buildCard({
      ...SIMULATED_RUNNING,
      latestEvent: {
        type: 'duplicate_ignored',
        message: 'Duplicate submission ignored',
        simulated: false,
        createdAt: new Date().toISOString(),
      },
    });

    stubBoard({ tickets: [duplicate] });
    renderBoard();

    const card = await cardLink({ name: /Preserve input order/ });

    expect(card).toHaveTextContent('Duplicate submission ignored');
    expect(within(card).getByText('SIMULATED')).toBeInTheDocument();
  });

  it('reports the chosen repository', async () => {
    stubBoard({ tickets: [QUEUED] });
    const { onSelectRepo } = renderBoard();

    await screen.findByRole('option', { name: 'demo/billing-api' });
    await userEvent.selectOptions(screen.getByLabelText('Repository'), 'demo/billing-api');

    expect(onSelectRepo).toHaveBeenCalledWith(2);
  });

  it('requests only the tickets of the selected repository', async () => {
    const fetchStub = stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets?repoId=2': respondOk({ body: boardOf({ tickets: [QUEUED] }) }),
    });

    renderBoard({ repoId: 2 });

    await cardLink({ name: /Retry helper/ });

    expect(fetchStub.callCountOf('GET /api/tickets?repoId=2')).toBe(1);
  });

  it('links a card to its timeline', async () => {
    stubBoard({ tickets: [QUEUED] });
    renderBoard();

    expect(await cardLink({ name: /Retry helper/ })).toHaveAttribute('href', '/tickets/7');
  });

  it('shows the empty-board hint', async () => {
    stubBoard({ tickets: [] });
    renderBoard();

    expect(
      await screen.findByText('No tickets yet. Submit one with pnpm intake:sample.'),
    ).toBeVisible();
  });

  it('shows a loading status before the board arrives', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': () => new Promise<Response>(() => undefined),
    });
    renderBoard();

    expect(await screen.findByRole('status')).toHaveTextContent('Loading board…');
  });

  it('shows an error notice when the API is unreachable', async () => {
    stubApi({
      'GET /api/repos': respondOk({ body: REPOS }),
      'GET /api/tickets': () => Promise.reject(new Error('connection refused')),
    });
    renderBoard();

    expect(await screen.findByRole('alert')).toBeVisible();
  });
});
