import type {
  RunSummary,
  TicketCard as TicketCardData,
  TimelineEvent,
} from '@agent-factory/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TicketCard } from '../src/features/board/TicketCard.tsx';
import { TimelineEvent as TimelineEventRow } from '../src/features/timeline/TimelineEvent.tsx';
import { renderInRouter } from './render.tsx';

const NOW = Date.parse('2026-11-30T07:32:00.000Z');
const SESSION_ID = 'claude-ab12';
const REPORTED_BY = 'reported by agent';

const buildRun = (overrides: Partial<RunSummary>): RunSummary => ({
  id: 3,
  status: 'running',
  workerId: SESSION_ID,
  agent: 'claude-code',
  simulated: false,
  pullRequestUrl: null,
  workspacePath: null,
  hasLog: false,
  traceUrl: null,
  sessionsStarted: 0,
  runCap: null,
  currency: 'USD',
  usage: null,
  ...overrides,
});

const buildCard = (overrides: Partial<TicketCardData>): TicketCardData => ({
  id: 7,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  stage: 'in_progress',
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
  updatedAt: '2026-11-30T07:31:06.000Z',
  ...overrides,
});

const buildEvent = (overrides: Partial<TimelineEvent>): TimelineEvent => ({
  id: 1,
  type: 'file_inspected',
  actor: SESSION_ID,
  message: 'Read src/map-limit.ts',
  simulated: false,
  payload: null,
  createdAt: '2026-11-30T07:31:02.000Z',
  ...overrides,
});

const renderCard = (card: TicketCardData) => renderInRouter(<TicketCard card={card} now={NOW} />);

const renderEvent = (event: TimelineEvent) =>
  render(
    <ul>
      <TimelineEventRow event={event} />
    </ul>,
  );

describe('the agent chip on a ticket card', () => {
  it('names the external agent and its session, and is not labelled SIMULATED', async () => {
    renderCard(buildCard({ currentRun: buildRun({}) }));

    expect(await screen.findByText('claude-code')).toBeInTheDocument();
    expect(screen.getByText(SESSION_ID)).toBeInTheDocument();
    expect(screen.queryByText('SIMULATED')).not.toBeInTheDocument();
  });

  it('shows the chip on a reserved run nobody has claimed yet', async () => {
    renderCard(buildCard({ currentRun: buildRun({ status: 'queued', workerId: null }) }));

    expect(await screen.findByText('claude-code')).toBeInTheDocument();
    expect(screen.getByText('unassigned')).toBeInTheDocument();
  });

  it('keeps SIMULATED for a simulated run and shows no chip', async () => {
    renderCard(
      buildCard({
        currentRun: buildRun({ agent: 'simulated', simulated: true, workerId: 'worker-a1f3' }),
      }),
    );

    expect(await screen.findByText('SIMULATED')).toBeInTheDocument();
    expect(screen.queryByText('simulated')).not.toBeInTheDocument();
  });

  it('shows neither a chip nor SIMULATED when the ticket has no run', async () => {
    renderCard(buildCard({}));

    expect(await screen.findByText('#12 Preserve input order in mapLimit')).toBeInTheDocument();
    expect(screen.queryByText('SIMULATED')).not.toBeInTheDocument();
    expect(screen.queryByText('claude-code')).not.toBeInTheDocument();
  });
});

describe('the reported-by-agent label on a timeline event', () => {
  it('labels an event whose payload source is agent_reported', () => {
    renderEvent(buildEvent({ payload: { source: 'agent_reported' } }));

    expect(screen.getByText(REPORTED_BY)).toBeInTheDocument();
  });

  it.each([
    ['no payload', null],
    ['a payload that is not agent-reported', { agent: 'simulated' }],
    ['a payload with another source', { source: 'factory' }],
  ])('does not label an event with %s', (_label, payload) => {
    renderEvent(buildEvent({ payload }));

    expect(screen.queryByText(REPORTED_BY)).not.toBeInTheDocument();
  });
});
