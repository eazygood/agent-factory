import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  HEADLESS,
  METERED,
  OLDEST,
  SIMULATED,
  renderTable,
  rowOf,
} from './ticket-table-fixtures.tsx';

describe('ticket table', () => {
  it('renders the seven column headers', async () => {
    renderTable({ tickets: [OLDEST] });

    await screen.findByRole('table');

    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Repo',
      'Issue',
      'Stage',
      'Agent',
      'Doing now',
      'Usage',
      'Updated',
    ]);
  });

  it('lists the newest ticket first', async () => {
    renderTable({ tickets: [OLDEST, HEADLESS, SIMULATED] });

    await screen.findByRole('table');
    const [, ...rows] = screen.getAllByRole('row');

    expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual([
      '#12 Simulated ticket',
      '#13 Headless ticket',
      '#11 Oldest ticket',
    ]);
  });

  it('shows the stage, the latest action and how long ago it changed', async () => {
    renderTable({ tickets: [SIMULATED, OLDEST] });

    const row = await rowOf({ title: 'Simulated ticket' });

    expect(within(row).getByText('demo/async-utils')).toBeInTheDocument();
    expect(within(row).getByText('In progress')).toBeInTheDocument();
    expect(within(row).getByText('Inspected src/map-limit.ts')).toBeInTheDocument();
    expect(within(row).getByText('1m ago')).toBeInTheDocument();
    expect(within(await rowOf({ title: 'Oldest ticket' })).getByText('—')).toBeInTheDocument();
  });

  it('shows the SIMULATED badge on a simulated run and none on claude-headless', async () => {
    renderTable({ tickets: [SIMULATED, HEADLESS] });

    expect(within(await rowOf({ title: 'Simulated ticket' })).getByText('SIMULATED')).toBeVisible();
    expect(within(await rowOf({ title: 'Headless ticket' })).queryByText('SIMULATED')).toBeNull();
  });

  it('names the agent and worker that own the ticket', async () => {
    renderTable({ tickets: [HEADLESS] });

    const row = await rowOf({ title: 'Headless ticket' });

    expect(within(row).getByText('claude-headless · w-1')).toBeInTheDocument();
    expect(within(row).getByText('Review')).toBeInTheDocument();
  });

  it('shows unassigned for a ticket without a run', async () => {
    renderTable({ tickets: [OLDEST] });

    expect(within(await rowOf({ title: 'Oldest ticket' })).getByText('unassigned')).toBeVisible();
  });

  it('shows the usage line in the Usage column', async () => {
    renderTable({ tickets: [METERED] });

    const row = await rowOf({ title: 'Metered ticket' });

    expect(within(row).getByText('≥ 48K tokens · ≥ $1.34 · running')).toBeVisible();
  });

  it('leaves the Usage cell empty when the ticket has no usage', async () => {
    renderTable({ tickets: [OLDEST] });

    const row = await rowOf({ title: 'Oldest ticket' });

    expect(within(row).queryByText(/tokens/)).toBeNull();
    expect(within(row).getAllByRole('cell')).toHaveLength(7);
    expect(within(row).getAllByRole('cell')[5]).toBeEmptyDOMElement();
  });
});
