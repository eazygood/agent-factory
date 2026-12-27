import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../../entities/coding-agent.ts';
import type { NewTicketEvent } from '../../entities/event.ts';
import { GITHUB_WEBHOOK_ACTOR } from '../../entities/github-webhook.ts';
import type {
  GithubDelivery,
  GithubWebhookOf,
  WebhookOutcome,
} from '../../entities/github-webhook.ts';
import type { Logger } from '../../types.ts';
import * as repoManager from '../repo-manager.ts';
import * as runManager from '../run-manager.ts';
import * as ticketManager from '../ticket-manager.ts';
import * as timelineManager from '../timeline-manager.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from './trigger-manager.ts';

const WEBHOOK_SOURCE = 'webhook';

const IGNORED_REASONS = {
  repoNotConnected: 'repo_not_connected',
  senderNotAllowed: 'sender_not_allowed',
  unknownPullRequest: 'unknown_pull_request',
  ticketDone: 'ticket_done',
  ticketClosed: 'ticket_closed',
} as const;

const NOT_STARTED_REASONS = {
  runActive: 'a run is already active. Request changes again when it finishes.',
  dailyCap: 'the daily run limit for this repository is reached',
} as const;

type Round = {
  db: Knex;
  delivery: GithubDelivery;
  webhook: GithubWebhookOf<'pull_request_review'>;
};

type RoundEvent = Pick<NewTicketEvent, 'ticketId' | 'runId' | 'type' | 'message'>;

// Only the integer pull request number goes into a message, never text from the review.
const requestedOn = ({ webhook }: Pick<Round, 'webhook'>) =>
  `Changes requested on pull request #${webhook.number}`;

const recordRoundEvent = ({
  round,
  event,
  stage,
}: {
  round: Round;
  event: RoundEvent;
  stage?: 'queued';
}) =>
  timelineManager.recordEvent({
    db: round.db,
    event: {
      ...event,
      actor: GITHUB_WEBHOOK_ACTOR,
      simulated: false,
      payload: { source: WEBHOOK_SOURCE, deliveryId: round.delivery.deliveryId },
    },
    stage,
  });

const recordNotStarted = async ({
  round,
  ticketId,
  reason,
}: {
  round: Round;
  ticketId: number;
  reason: string;
}): Promise<WebhookOutcome> => {
  await recordRoundEvent({
    round,
    event: {
      ticketId,
      runId: null,
      type: 'duplicate_ignored',
      message: `${requestedOn(round)}, not started: ${reason}`,
    },
  });

  return 'handled';
};

const queueRun = async ({
  round,
  ticketId,
}: {
  round: Round;
  ticketId: number;
}): Promise<WebhookOutcome> => {
  const run = await runManager.createOneIfNoneActive({
    db: round.db,
    ticketId,
    agent: HEADLESS_AGENT_NAME,
    review: round.webhook.review,
  });

  if (!run) {
    return recordNotStarted({ round, ticketId, reason: NOT_STARTED_REASONS.runActive });
  }

  await recordRoundEvent({
    round,
    event: { ticketId, runId: run.id, type: 'run_queued', message: requestedOn(round) },
    stage: 'queued',
  });

  return 'handled';
};

// Matched by repo and pull request number, as an outcome is; the head ref proves nothing. Runs
// inside the delivery's transaction, so a failure rolls back the delivery row with it.
export const queueReviewRound = async ({
  db,
  log,
  delivery,
  webhook,
}: Round & { log: Logger }): Promise<WebhookOutcome> => {
  const { repoGithubId, number, sender, review } = webhook;
  const ignore = ({ reason }: { reason: string }): WebhookOutcome => {
    log.info({ repoGithubId, number, reviewId: review.id, reason }, 'Review ignored');

    return 'ignored';
  };
  const repo = await repoManager.findOneByGithubId({ db, githubId: repoGithubId });

  if (repo?.status !== 'connected') {
    return ignore({ reason: IGNORED_REASONS.repoNotConnected });
  }

  if (!repo.allowedSenders.includes(sender)) {
    return ignore({ reason: IGNORED_REASONS.senderNotAllowed });
  }

  const pullRequestRun = await runManager.findOneByPullRequest({ db, repoGithubId, number });

  if (!pullRequestRun) {
    return ignore({ reason: IGNORED_REASONS.unknownPullRequest });
  }

  const { ticketId } = pullRequestRun;
  const ticket = await ticketManager.findOne({ db, ticketId });

  if (ticket?.stage === 'done') {
    return ignore({ reason: IGNORED_REASONS.ticketDone });
  }

  if (ticket?.stage === 'closed') {
    return ignore({ reason: IGNORED_REASONS.ticketClosed });
  }

  const round = { db, delivery, webhook };
  const runsToday = await runManager.countCreatedInLastDayForRepo({ db, repoId: repo.id });

  // The same soft cap as a label trigger.
  if (runsToday >= MAX_RUNS_PER_REPO_PER_DAY) {
    return recordNotStarted({ round, ticketId, reason: NOT_STARTED_REASONS.dailyCap });
  }

  return queueRun({ round, ticketId });
};
