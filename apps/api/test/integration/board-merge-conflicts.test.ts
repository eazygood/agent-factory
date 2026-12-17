import { BoardSchema, TicketTimelineSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { githubManager, ticketManager } from '../../src/managers/index.ts';
import { useApiApp } from '../support/api-app.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { capturingLogger, WORKER } from '../support/github-run-fixtures.ts';
import { CONFLICTED_MESSAGE, seedReviewTicket } from '../support/merge-conflict-fixtures.ts';
import { seedConfigRepo } from '../support/repo-config-fixtures.ts';

const ISSUE_NUMBER = 12;

describe('merge conflicts on the board and the timeline', () => {
  const { app } = useApiApp();
  const db = () => app().db;

  const seedReview = async () => {
    await seedConfigRepo({ db: db() });

    return seedReviewTicket({ db: db(), issueNumber: ISSUE_NUMBER });
  };

  const refreshWith = ({ status }: { status: 'conflicting' | 'mergeable' }) =>
    githubManager.mergeConflictManager.refreshMergeConflicts({
      db: db(),
      github: fakeRunPorts({
        github: { fetchPullRequestMergeStatus: () => Promise.resolve(status) },
      }).ports.github,
      actor: WORKER,
      logger: capturingLogger(),
    });

  const readCard = async ({ ticketId }: { ticketId: number }) =>
    BoardSchema.parse((await app().inject({ url: '/api/tickets' })).json()).tickets.find(
      (card) => card.id === ticketId,
    );

  const readTimelineTicket = async ({ ticketId }: { ticketId: number }) =>
    TicketTimelineSchema.parse((await app().inject({ url: `/api/tickets/${ticketId}` })).json())
      .ticket;

  it('shows a review ticket without conflicts as clear', async () => {
    const { ticketId } = await seedReview();

    expect(await readCard({ ticketId })).toMatchObject({
      stage: 'review',
      hasMergeConflicts: false,
    });
    expect(await readTimelineTicket({ ticketId })).toMatchObject({ hasMergeConflicts: false });
  });

  it('shows the conflict on the card, with the fixed message as its latest event', async () => {
    const { ticketId } = await seedReview();

    await refreshWith({ status: 'conflicting' });

    expect(await readCard({ ticketId })).toMatchObject({
      stage: 'review',
      hasMergeConflicts: true,
      latestEvent: { type: 'pull_request_conflicted', message: CONFLICTED_MESSAGE },
    });
  });

  it('shows the conflict on the ticket page too', async () => {
    const { ticketId } = await seedReview();

    await refreshWith({ status: 'conflicting' });

    expect(await readTimelineTicket({ ticketId })).toMatchObject({ hasMergeConflicts: true });
  });

  it('shows the card as clear again once the pull request merges cleanly', async () => {
    const { ticketId } = await seedReview();

    await refreshWith({ status: 'conflicting' });
    await refreshWith({ status: 'mergeable' });

    expect(await readCard({ ticketId })).toMatchObject({
      hasMergeConflicts: false,
      latestEvent: { type: 'pull_request_conflicts_cleared' },
    });
  });

  it('shows no conflict once the ticket has left review', async () => {
    const { ticketId } = await seedReview();

    await refreshWith({ status: 'conflicting' });
    await ticketManager.updateOne({ db: db(), ticketId, stage: 'failed' });

    expect(await readCard({ ticketId })).toMatchObject({
      stage: 'failed',
      hasMergeConflicts: false,
    });
  });
});
