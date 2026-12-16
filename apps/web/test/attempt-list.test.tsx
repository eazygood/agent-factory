import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AttemptList } from '../src/features/timeline/AttemptList.tsx';
import { buildRun } from './run-fixtures.ts';
import { buildRunUsage } from './usage-fixtures.ts';

const rowOf = ({ run }: { run: number }) =>
  screen.getByRole('row', { name: new RegExp(`Run #${run}`) });

const cellTexts = ({ row }: { row: HTMLElement }) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('AttemptList', () => {
  it('one row per run with input, output, cache write, cache read, calls, models, cost, billing, state', () => {
    const newest = buildRun({ id: 5, usage: buildRunUsage() });
    const oldest = buildRun({
      id: 3,
      usage: buildRunUsage({
        inputTokens: 950,
        outputTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        cacheReadTokens: 0,
        modelCalls: 2,
        models: ['claude-sonnet-5-5', 'claude-haiku-4-5'],
        costUsd: 0.0042,
        billing: 'subscription',
        state: 'at_least',
      }),
    });

    render(<AttemptList runs={[newest, oldest]} />);

    const [, ...rows] = screen.getAllByRole('row');

    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'Run #5',
      'Run #3',
    ]);
    expect(cellTexts({ row: rows[0]! })).toEqual([
      '12K',
      '2K',
      '50K',
      '1.2M',
      '14',
      'claude-sonnet-5-5',
      '$1.34',
      'API key',
      'exact',
    ]);
    expect(cellTexts({ row: rows[1]! })).toEqual([
      '950',
      '0',
      '0',
      '0',
      '2',
      'claude-sonnet-5-5, claude-haiku-4-5',
      '$0.0042',
      'Subscription',
      'at least',
    ]);
  });

  it('labels every column', () => {
    render(<AttemptList runs={[buildRun({ usage: buildRunUsage() })]} />);

    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Run',
      'Input',
      'Output',
      'Cache write',
      'Cache read',
      'Calls',
      'Models',
      'Cost',
      'Billing',
      'State',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Attempts' })).toBeVisible();
  });

  it('a run with usage null shows No usage', () => {
    render(<AttemptList runs={[buildRun({ id: 4, usage: null })]} />);

    const row = rowOf({ run: 4 });

    expect(within(row).getByRole('rowheader')).toHaveTextContent('Run #4');
    expect(within(row).getByText('No usage yet')).toBeVisible();
    expect(within(row).getAllByRole('cell')).toHaveLength(1);
  });

  it('reads the unknown calls only when there are any', () => {
    render(
      <AttemptList
        runs={[
          buildRun({ id: 5, usage: buildRunUsage({ modelCalls: 14, unknownCalls: 2 }) }),
          buildRun({ id: 3, usage: buildRunUsage({ modelCalls: 9, unknownCalls: 0 }) }),
        ]}
      />,
    );

    expect(within(rowOf({ run: 5 })).getByText('14 (2 unknown)')).toBeVisible();
    expect(within(rowOf({ run: 3 })).getByText('9')).toBeVisible();
  });

  it.each([
    ['live', 'running'],
    ['at_least', 'at least'],
    ['exact', 'exact'],
  ] as const)('reads the %s state as "%s"', (state, text) => {
    render(<AttemptList runs={[buildRun({ id: 5, usage: buildRunUsage({ state }) })]} />);

    expect(within(rowOf({ run: 5 })).getByText(text)).toBeVisible();
  });

  it('reads a null cost as cost unknown', () => {
    render(<AttemptList runs={[buildRun({ id: 5, usage: buildRunUsage({ costUsd: null }) })]} />);

    const cells = cellTexts({ row: rowOf({ run: 5 }) });

    expect(cells).toContain('cost unknown');
    expect(cells.join('')).not.toContain('$');
  });

  it('shows a dash for a run that called no model', () => {
    render(<AttemptList runs={[buildRun({ id: 5, usage: buildRunUsage({ models: [] }) })]} />);

    expect(cellTexts({ row: rowOf({ run: 5 }) })[5]).toBe('—');
  });

  it('renders a model id as plain text', () => {
    const hostile = '<img src=x onerror="alert(1)">';

    render(
      <AttemptList runs={[buildRun({ id: 5, usage: buildRunUsage({ models: [hostile] }) })]} />,
    );

    expect(within(rowOf({ run: 5 })).getByText(hostile)).toBeVisible();
    expect(document.querySelector('img')).toBeNull();
  });

  it('shows an empty state and no table when the ticket has no attempts yet', () => {
    render(<AttemptList runs={[]} />);

    expect(screen.getByRole('heading', { level: 2, name: 'Attempts' })).toBeVisible();
    expect(screen.getByText('No attempts yet.')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
