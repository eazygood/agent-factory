import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

const FAILED_WITH_EVERYTHING = buildRun({
  status: 'failed',
  pullRequestUrl: null,
  workspacePath: WORKSPACE_PATH,
  hasLog: true,
});

const installClipboard = ({ writeText }: { writeText: (text: string) => Promise<void> }) =>
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

describe('RunLinks', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('links the pull request in a new tab', () => {
    render(<RunLinks run={buildRun({ status: 'succeeded', pullRequestUrl: PULL_REQUEST_URL })} />);

    const link = screen.getByRole('link', { name: /pull request/i });

    expect(link).toHaveAttribute('href', PULL_REQUEST_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('links the pull request whatever the run status', () => {
    render(<RunLinks run={buildRun({ status: 'failed', pullRequestUrl: PULL_REQUEST_URL })} />);

    expect(screen.getByRole('link', { name: /pull request/i })).toBeVisible();
  });

  describe('View log', () => {
    it('opens the log route in a new tab for a failed run that has a log', () => {
      render(<RunLinks run={FAILED_WITH_EVERYTHING} />);

      const link = screen.getByRole('link', { name: 'View log' });

      expect(link).toHaveAttribute('href', '/api/runs/3/log');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it.each(['succeeded', 'running', 'queued'] as const)(
      'is not offered for a %s run that has a log',
      (status) => {
        render(<RunLinks run={buildRun({ status, hasLog: true, workspacePath: null })} />);

        expect(screen.queryByRole('link', { name: 'View log' })).toBeNull();
      },
    );

    it('is not offered for a failed run without a log', () => {
      render(<RunLinks run={{ ...FAILED_WITH_EVERYTHING, hasLog: false }} />);

      expect(screen.queryByRole('link', { name: 'View log' })).toBeNull();
    });
  });

  describe('the workspace path', () => {
    it('is shown for a failed run with a Copy path button that copies it', async () => {
      const writeText = vi.fn(() => Promise.resolve());

      installClipboard({ writeText });
      render(<RunLinks run={FAILED_WITH_EVERYTHING} />);

      expect(screen.getByText(WORKSPACE_PATH)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Copy path' }));

      expect(writeText).toHaveBeenCalledExactlyOnceWith(WORKSPACE_PATH);
      expect(await screen.findByText('Copied')).toBeVisible();
    });

    it('survives a clipboard that refuses, and says so', async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);

      process.on('unhandledRejection', onUnhandled);
      installClipboard({ writeText: () => Promise.reject(new Error('denied')) });

      try {
        render(<RunLinks run={FAILED_WITH_EVERYTHING} />);
        fireEvent.click(screen.getByRole('button', { name: 'Copy path' }));

        expect(await screen.findByText('Copy failed')).toBeVisible();
        await waitFor(() => expect(unhandled).toEqual([]));
        expect(screen.queryByText('Copied')).toBeNull();
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });

    it('forgets "Copied" when the page moves on to the next run', async () => {
      installClipboard({ writeText: () => Promise.resolve() });
      const { rerender } = render(<RunLinks run={FAILED_WITH_EVERYTHING} />);

      fireEvent.click(screen.getByRole('button', { name: 'Copy path' }));
      expect(await screen.findByText('Copied')).toBeVisible();

      rerender(<RunLinks run={{ ...FAILED_WITH_EVERYTHING, id: FAILED_WITH_EVERYTHING.id + 1 }} />);

      expect(screen.queryByText('Copied')).toBeNull();
    });

    it('is hidden for a succeeded run, whose workspace is already deleted', () => {
      render(<RunLinks run={{ ...FAILED_WITH_EVERYTHING, status: 'succeeded' }} />);

      expect(screen.queryByText(WORKSPACE_PATH)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Copy path' })).toBeNull();
    });

    it('is hidden for a failed run that stored none', () => {
      render(<RunLinks run={{ ...FAILED_WITH_EVERYTHING, workspacePath: null }} />);

      expect(screen.queryByRole('button', { name: 'Copy path' })).toBeNull();
    });
  });

  it('renders nothing for a simulated run', () => {
    const simulated = buildRun({
      agent: 'simulated',
      simulated: true,
      status: 'failed',
      pullRequestUrl: PULL_REQUEST_URL,
      workspacePath: WORKSPACE_PATH,
      hasLog: true,
      traceUrl: TRACE_URL,
    });

    const { container } = render(<RunLinks run={simulated} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a run with nothing to offer', () => {
    const { container } = render(<RunLinks run={buildRun({ status: 'running' })} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('is what the ticket page shows for the current run', async () => {
    const run = buildRun({ status: 'succeeded', pullRequestUrl: PULL_REQUEST_URL });

    stubApi({
      'GET /api/tickets/7': respondOk({
        body: { ticket: buildCard({ currentRun: run }), events: [], runs: [] },
      }),
    });

    renderInRouter(<TimelineScreen ticketId={7} />);

    expect(await screen.findByRole('link', { name: /pull request/i })).toHaveAttribute(
      'href',
      PULL_REQUEST_URL,
    );
  });
});
