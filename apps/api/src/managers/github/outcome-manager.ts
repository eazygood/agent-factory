import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { GITHUB_WEBHOOK_ACTOR } from '../../entities/github-webhook.ts';
import type {
  GithubDelivery,
  GithubWebhookOf,
  WebhookOutcome,
} from '../../entities/github-webhook.ts';
import * as runManager from '../run-manager.ts';
import * as ticketManager from '../ticket-manager.ts';
import * as timelineManager from '../timeline-manager.ts';

const WEBHOOK_SOURCE = 'webhook';

// Only the integer pull request number goes into the message, never text from the payload.
const OUTCOMES = {
  merged: {
    type: 'pull_request_merged',
    stage: 'done',
    message: (number: number) => `Pull request #${number} merged`,
  },
  closed: {
    type: 'pull_request_closed',
    stage: 'failed',
    message: (number: number) => `Pull request #${number} closed without merging`,
  },
} as const satisfies Record<
  string,
  { type: string; stage: TicketStage; message: (number: number) => string }
>;

// Matched by repo and pull request number alone: the head ref is a filter at the boundary and
// proves nothing, since anyone can name a fork's branch like ours. Runs inside the delivery's
// transaction, so a failure rolls back the delivery row with it.
export const recordPullRequestClosed = async ({
  db,
  delivery,
  webhook,
}: {
  db: Knex;
  delivery: GithubDelivery;
  webhook: GithubWebhookOf<'pull_request_closed'>;
}): Promise<WebhookOutcome> => {
  const { repoGithubId, number, merged, headCommit } = webhook;
  const run = await runManager.findOneByPullRequest({ db, repoGithubId, number });

  if (!run) {
    return 'ignored';
  }

  const outcome = merged ? OUTCOMES.merged : OUTCOMES.closed;
  const ticket = await ticketManager.findOne({ db, ticketId: run.ticketId });
  // A closed ticket stays closed: the event is recorded and the stage left alone.
  const stage = ticket?.stage === 'closed' && !merged ? undefined : outcome.stage;

  // Only the last commit is compared: one a person made before a later factory round is missed.
  const factoryCommits = await runManager.findPushedCommitsForTicket({
    db,
    ticketId: run.ticketId,
  });

  await timelineManager.recordEvent({
    db,
    event: {
      ticketId: run.ticketId,
      runId: run.id,
      type: outcome.type,
      actor: GITHUB_WEBHOOK_ACTOR,
      message: outcome.message(number),
      simulated: false,
      payload: {
        source: WEBHOOK_SOURCE,
        deliveryId: delivery.deliveryId,
        headPushedByFactory: factoryCommits.includes(headCommit),
      },
    },
    stage,
  });

  return 'handled';
};
