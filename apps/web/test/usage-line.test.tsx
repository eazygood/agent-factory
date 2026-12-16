import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { UsageLine } from '../src/shared/UsageLine.tsx';
import { buildUsageTotal } from './usage-fixtures.ts';

describe('UsageLine', () => {
  it('48_213 tokens and 1.3449 dollars read "48K tokens · $1.34"', () => {
    render(<UsageLine usage={buildUsageTotal({ totalTokens: 48_213, costUsd: 1.3449 })} />);

    expect(screen.getByText('48K tokens · $1.34')).toBeVisible();
  });

  it('at least shows ≥ before the tokens and the cost; live shows running; costUnknown replaces the dollars', () => {
    const { rerender } = render(<UsageLine usage={buildUsageTotal({ atLeast: true })} />);

    expect(screen.getByText('≥ 48K tokens · ≥ $1.34')).toBeVisible();

    rerender(<UsageLine usage={buildUsageTotal({ live: true })} />);

    expect(screen.getByText('48K tokens · $1.34 · running')).toBeVisible();

    rerender(<UsageLine usage={buildUsageTotal({ costUnknown: true })} />);

    expect(screen.getByText('48K tokens · cost unknown')).toBeVisible();
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it('keeps the flags independent and in order when they combine', () => {
    const usage = buildUsageTotal({ atLeast: true, live: true, costUnknown: true });

    render(<UsageLine usage={usage} />);

    expect(screen.getByText('≥ 48K tokens · cost unknown · running')).toBeVisible();
  });

  it('puts ≥ on a known cost of an at-least total, and only on the cost and the tokens', () => {
    render(<UsageLine usage={buildUsageTotal({ atLeast: true, costUsd: 0.5 })} />);

    const line = screen.getByText('≥ 48K tokens · ≥ $0.50');

    expect(line.textContent?.match(/≥/g)).toHaveLength(2);
  });

  it.each([
    { costUnknown: true, costUsd: 1.3449 },
    { costUnknown: false, costUsd: null },
  ])('puts no ≥ on an unknown cost of an at-least total (%o)', (cost) => {
    render(<UsageLine usage={buildUsageTotal({ atLeast: true, ...cost })} />);

    expect(screen.getByText('≥ 48K tokens · cost unknown')).toBeVisible();
  });

  it('reads cost unknown when the cost is null even though costUnknown is false', () => {
    render(<UsageLine usage={buildUsageTotal({ costUsd: null, costUnknown: false })} />);

    expect(screen.getByText('48K tokens · cost unknown')).toBeVisible();
  });

  it('lets the costUnknown flag win over a dollar figure that is present', () => {
    render(<UsageLine usage={buildUsageTotal({ costUsd: 1.3449, costUnknown: true })} />);

    expect(screen.getByText('48K tokens · cost unknown')).toBeVisible();
  });

  it('shows no state copy when no flag is set', () => {
    render(<UsageLine usage={buildUsageTotal()} />);

    const line = screen.getByText(/tokens/);

    expect(line).not.toHaveTextContent('≥');
    expect(line).not.toHaveTextContent('running');
    expect(line).not.toHaveTextContent('cost unknown');
  });
});
