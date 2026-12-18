import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RunLinks } from '../src/features/timeline/RunLinks.tsx';
import { TimelineScreen } from '../src/features/timeline/TimelineScreen.tsx';
import { respondOk, stubApi } from './fetch-stub.ts';
import { renderInRouter } from './render.tsx';
import {
  PULL_REQUEST_URL,
  TRACE_URL,
  WORKSPACE_PATH,
  buildCard,
  buildRun,
} from './run-fixtures.ts';

const OPEN_TRACE = { name: 'Open trace' };

describe('RunLinks, Open trace', () => {
  it('shows Open trace in a new tab when the run has a trace', () => {
    const { rerender } = render(<RunLinks run={buildRun({ traceUrl: TRACE_URL })} />);

    const link = screen.getByRole('link', OPEN_TRACE);

    expect(link).toHaveAttribute('href', TRACE_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    rerender(<RunLinks run={buildRun({ status: 'succeeded', traceUrl: TRACE_URL })} />);

    expect(screen.getByRole('link', OPEN_TRACE)).toHaveAttribute('href', TRACE_URL);
  });

  it('shows no trace link without one', () => {
    render(<RunLinks run={buildRun({ status: 'failed', pullRequestUrl: PULL_REQUEST_URL })} />);

    expect(screen.queryByRole('link', OPEN_TRACE)).toBeNull();
  });

  it('a succeeded run with only a trace still renders its links', () => {
    const { container } = render(
      <RunLinks run={buildRun({ status: 'succeeded', traceUrl: TRACE_URL })} />,
    );

    expect(container).not.toBeEmptyDOMElement();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('sits beside the log link of a failed run', () => {
    const failed = buildRun({
      status: 'failed',
      hasLog: true,
      workspacePath: WORKSPACE_PATH,
      traceUrl: TRACE_URL,
    });

    render(<RunLinks run={failed} />);

    expect(screen.getByRole('link', { name: 'View log' })).toBeVisible();
    expect(screen.getByRole('link', OPEN_TRACE)).toBeVisible();
  });
});

describe('the ticket page, Open trace', () => {
  const stubTimeline = ({ traceUrl }: { traceUrl: string }) =>
    stubApi({
      'GET /api/tickets/7': respondOk({
        body: {
          ticket: buildCard({ currentRun: buildRun({ status: 'succeeded', traceUrl }) }),
          events: [],
          runs: [],
        },
      }),
    });

  it('offers the current run trace', async () => {
    stubTimeline({ traceUrl: TRACE_URL });

    renderInRouter(<TimelineScreen ticketId={7} />);

    expect(await screen.findByRole('link', OPEN_TRACE)).toHaveAttribute('href', TRACE_URL);
  });

  it('never turns a javascript: trace url into a link', async () => {
    stubTimeline({ traceUrl: 'javascript:alert(document.cookie)' });

    renderInRouter(<TimelineScreen ticketId={7} />);

    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('link', OPEN_TRACE)).toBeNull();
  });
});
