import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SessionsLine } from '../src/shared/SessionsLine.tsx';
import { buildRun } from './run-fixtures.ts';

describe('SessionsLine', () => {
  it.each([
    { sessionsStarted: 1, text: '1 of 3 sessions' },
    { sessionsStarted: 2, text: '2 of 3 sessions' },
    { sessionsStarted: 3, text: '3 of 3 sessions' },
  ])('reads "$text" when $sessionsStarted sessions started', ({ sessionsStarted, text }) => {
    render(<SessionsLine run={buildRun({ sessionsStarted })} />);

    expect(screen.getByText(text)).toBeVisible();
  });

  it('renders nothing for a run that has not started a session', () => {
    const { container } = render(<SessionsLine run={buildRun({ sessionsStarted: 0 })} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a simulated run, which never runs sessions', () => {
    const { container } = render(
      <SessionsLine run={buildRun({ simulated: true, agent: 'simulated', sessionsStarted: 2 })} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
