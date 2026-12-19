import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { RunCapMeter } from '../src/shared/RunCapMeter.tsx';
import { respondOk, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import { buildCard, buildRun } from './run-fixtures.ts';
import { buildRunUsage } from './usage-fixtures.ts';

const runSpending = ({ costUsd, cap = 2 }: { costUsd: number | null; cap?: number | null }) =>
  buildRun({ runCapUsd: cap, usage: buildRunUsage({ costUsd }) });

describe('RunCapMeter', () => {
  it('reads "$0.43 of $2.00 this run" with a normal level', () => {
    render(<RunCapMeter run={runSpending({ costUsd: 0.43 })} />);

    expect(screen.getByText('$0.43 of $2.00 this run')).toBeVisible();
    expect(screen.getByRole('meter')).toHaveAttribute('data-level', 'normal');
  });

  it('turns "near" once 80 percent of the cap is spent', () => {
    render(<RunCapMeter run={runSpending({ costUsd: 1.7 })} />);

    expect(screen.getByText('$1.70 of $2.00 this run')).toBeVisible();
    expect(screen.getByRole('meter')).toHaveAttribute('data-level', 'near');
  });

  it('turns "used" when the cap is spent', () => {
    render(<RunCapMeter run={runSpending({ costUsd: 2 })} />);

    expect(screen.getByRole('meter')).toHaveAttribute('data-level', 'used');
  });

  it('fills the bar with the share of the cap spent, and never past full', () => {
    const { rerender } = render(<RunCapMeter run={runSpending({ costUsd: 0.5 })} />);

    expect(screen.getByRole('meter').firstElementChild).toHaveStyle({ width: '25%' });

    rerender(<RunCapMeter run={runSpending({ costUsd: 2.6 })} />);

    expect(screen.getByRole('meter').firstElementChild).toHaveStyle({ width: '100%' });
  });

  it('names the bar and gives it a value for assistive technology', () => {
    render(<RunCapMeter run={runSpending({ costUsd: 0.5 })} />);

    expect(
      screen.getByRole('meter', { name: 'Share of the run spending limit used' }),
    ).toHaveAttribute('aria-valuenow', '25');
  });

  it('reads an unknown cost as unknown, never as $0, and draws no bar', () => {
    render(<RunCapMeter run={runSpending({ costUsd: null })} />);

    expect(screen.getByText('cost unknown of $2.00 this run')).toBeVisible();
    expect(screen.queryByText(/\$0\.00 of/)).toBeNull();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('marks a lower bound with ≥, as the usage line does', () => {
    render(
      <RunCapMeter
        run={buildRun({
          runCapUsd: 2,
          usage: buildRunUsage({ costUsd: 0.43, state: 'at_least' }),
        })}
      />,
    );

    expect(screen.getByText('≥ $0.43 of $2.00 this run')).toBeVisible();
  });

  it('reads this run only, so a retry starts the bar over', () => {
    const retry = buildRun({ id: 9, runCapUsd: 2, usage: buildRunUsage({ costUsd: 0.05 }) });

    render(<RunCapMeter run={retry} />);

    expect(screen.getByText('$0.05 of $2.00 this run')).toBeVisible();
  });

  it.each([
    { name: 'a run with no cap', run: runSpending({ costUsd: 0.43, cap: null }) },
    { name: 'a run with no usage yet', run: buildRun({ runCapUsd: 2, usage: null }) },
    { name: 'no run', run: null },
  ])('renders nothing for $name', ({ run }) => {
    const { container } = render(<RunCapMeter run={run} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('the run cap meter on the ticket page', () => {
  it("shows the current run's spend against its cap in the header", async () => {
    const run = runSpending({ costUsd: 0.43 });

    stubApi({
      'GET /api/tickets/7': respondOk({
        body: { ticket: buildCard({ currentRun: run }), events: [], runs: [run] },
      }),
    });
    renderInRouter(<TimelineScreen ticketId={7} />);

    expect(await screen.findByText('$0.43 of $2.00 this run')).toBeVisible();
  });
});
