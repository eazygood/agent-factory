import type { Knex } from 'knex';

import { GITHUB_WEBHOOK_ACTOR } from '../../entities/github-webhook.ts';
import type {
  GithubDelivery,
  GithubWebhookOf,
  IssueCloseReason,
  WebhookOutcome,
} from '../../entities/github-webhook.ts';
import * as repoManager from '../repo-manager.ts';
import * as ticketManager from '../ticket-manager.ts';
import * as timelineManager from '../timeline-manager.ts';

const WEBHOOK_SOURCE = 'webhook';

// Fixed text chosen from GitHub's reason; the payload's own text never reaches the timeline.
const CLOSED_MESSAGES: Record<IssueCloseReason | 'general', string> = {
  completed: 'The issue was closed on GitHub as completed, so the ticket is closed',
  not_planned: 'The issue was closed on GitHub as not planned, so the ticket is closed',
  duplicate: 'The issue was closed on GitHub as a duplicate, so the ticket is closed',
  general: 'The issue was closed on GitHub, so the ticket is closed',
};
const REOPENED_MESSAGE = 'The issue was reopened on GitHub, so the ticket is failed again';

type Change = {
  db: Knex;
  delivery: GithubDelivery;
  repoGithubId: number;
  issueNumber: number;
};

// No sender allowlist: neither event can start a run. The repo must still be connected.
// One UPDATE sets the flag and moves the stage; the event is written only when the stage moved.
const applyChange = async ({
  change,
  issueClosed,
  event,
}: {
  change: Change;
  issueClosed: boolean;
  event: { type: 'ticket_closed' | 'ticket_reopened'; message: string };
}): Promise<WebhookOutcome> => {
  const { db, delivery, repoGithubId, issueNumber } = change;
  const repo = await repoManager.findOneByGithubId({ db, githubId: repoGithubId });

  if (repo?.status !== 'connected') {
    return 'ignored';
  }

  const ticket = await ticketManager.findOneByIssue({ db, repoId: repo.id, issueNumber });

  if (!ticket) {
    return 'ignored';
  }

  const result = await ticketManager.updateOneIssueClosed({
    db,
    ticketId: ticket.id,
    issueClosed,
  });

  if (!result || result.previousStage === result.stage) {
    return 'handled';
  }

  await timelineManager.recordEvent({
    db,
    event: {
      ticketId: ticket.id,
      runId: null,
      ...event,
      actor: GITHUB_WEBHOOK_ACTOR,
      simulated: false,
      payload: { source: WEBHOOK_SOURCE, deliveryId: delivery.deliveryId },
    },
  });

  return 'handled';
};

export const closeTicket = ({
  db,
  delivery,
  webhook,
}: {
  db: Knex;
  delivery: GithubDelivery;
  webhook: GithubWebhookOf<'issue_closed'>;
}): Promise<WebhookOutcome> =>
  applyChange({
    change: { db, delivery, ...webhook },
    issueClosed: true,
    event: { type: 'ticket_closed', message: CLOSED_MESSAGES[webhook.reason ?? 'general'] },
  });

// Back to failed, so Try again returns. No run starts.
export const reopenTicket = ({
  db,
  delivery,
  webhook,
}: {
  db: Knex;
  delivery: GithubDelivery;
  webhook: GithubWebhookOf<'issue_reopened'>;
}): Promise<WebhookOutcome> =>
  applyChange({
    change: { db, delivery, ...webhook },
    issueClosed: false,
    event: { type: 'ticket_reopened', message: REOPENED_MESSAGE },
  });
