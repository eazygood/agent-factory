import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../../entities/coding-agent.ts';
import type { NewTicketEvent } from '../../entities/event.ts';
import { GITHUB_WEBHOOK_ACTOR } from '../../entities/github-webhook.ts';
import type {
  GithubDelivery,
  GithubWebhookOf,
  WebhookOutcome,
} from '../../entities/github-webhook.ts';
import type { RunReview } from '../../entities/run.ts';
import type { Ticket } from '../../entities/ticket.ts';
import { findCarriedReview } from '../carried-review.ts';
import * as runManager from '../run-manager.ts';
import * as ticketManager from '../ticket-manager.ts';
import * as timelineManager from '../timeline-manager.ts';

const WEBHOOK_SOURCE = 'webhook';
const ACTIVE_RUN_REASON = 'a run is already active';

// Why a relabel of a ticket that is not failed starts nothing. Failed and closed are the stages
// that retry, so they have no entry.
const IGNORED_REASON_BY_STAGE: Record<Exclude<TicketStage, 'failed' | 'closed'>, string> = {
  queued: ACTIVE_RUN_REASON,
  in_progress: ACTIVE_RUN_REASON,
  review: 'the ticket is in review',
  done: 'the ticket is done',
};

export type Trigger = {
  db: Knex;
  delivery: GithubDelivery;
  webhook: GithubWebhookOf<'issue_labeled'>;
  repoId: number;
};

type TriggerEvent = Pick<NewTicketEvent, 'ticketId' | 'runId' | 'type' | 'message'>;

// Owner, name and number are validated at the boundary; the title and the body never go here.
const issueReference = ({ webhook }: Pick<Trigger, 'webhook'>) =>
  `${webhook.repository.owner}/${webhook.repository.name}#${webhook.issue.number}`;

const snapshotOf = ({ webhook }: Pick<Trigger, 'webhook'>) => {
  const { title, body, labels } = webhook.issue;

  return { title, body, labels };
};

const recordTriggerEvent = ({
  trigger,
  event,
  stage,
}: {
  trigger: Trigger;
  event: TriggerEvent;
  stage?: TicketStage;
}) =>
  timelineManager.recordEvent({
    db: trigger.db,
    event: {
      ...event,
      actor: GITHUB_WEBHOOK_ACTOR,
      simulated: false,
      payload: { source: WEBHOOK_SOURCE, deliveryId: trigger.delivery.deliveryId },
    },
    stage,
  });

const recordIgnored = async ({
  trigger,
  ticketId,
  reason,
}: {
  trigger: Trigger;
  ticketId: number;
  reason: string;
}): Promise<WebhookOutcome> => {
  await recordTriggerEvent({
    trigger,
    event: {
      ticketId,
      runId: null,
      type: 'duplicate_ignored',
      message: `Label on ${issueReference(trigger)} ignored: ${reason}`,
    },
  });

  return 'handled';
};

const queueRun = ({
  trigger,
  ticketId,
  review,
}: {
  trigger: Trigger;
  ticketId: number;
  review?: RunReview | null;
}) =>
  runManager.createOneIfNoneActive({
    db: trigger.db,
    ticketId,
    agent: HEADLESS_AGENT_NAME,
    review,
  });

const queueNewTicket = async ({
  trigger,
  ticket,
}: {
  trigger: Trigger;
  ticket: Ticket;
}): Promise<WebhookOutcome> => {
  const run = await queueRun({ trigger, ticketId: ticket.id });

  if (!run) {
    throw new Error(`Ticket ${ticket.id} was created in this transaction with a run active`);
  }

  await recordTriggerEvent({
    trigger,
    event: {
      ticketId: ticket.id,
      runId: null,
      type: 'ticket_created',
      message: `Ticket created from ${issueReference(trigger)}, labelled by ${trigger.webhook.sender}`,
    },
  });
  await recordTriggerEvent({
    trigger,
    event: { ticketId: ticket.id, runId: run.id, type: 'run_queued', message: 'Run queued' },
  });

  return 'handled';
};

// The stage only picks the message and the retry; the unique index on active runs has the last
// word, so a failed ticket whose run another delivery just queued is still refused.
const handleExisting = async ({ trigger }: { trigger: Trigger }): Promise<WebhookOutcome> => {
  const { db, repoId, webhook } = trigger;
  const found = await ticketManager.findOneByIssue({
    db,
    repoId,
    issueNumber: webhook.issue.number,
  });

  if (!found) {
    throw new Error(`Ticket for ${issueReference(trigger)} vanished during a label trigger`);
  }

  // Locked and read again, so a close arriving with this label waits and finds the ticket queued.
  const ticket = await ticketManager.findOne({ db, ticketId: found.id, forUpdate: true });

  if (!ticket) {
    throw new Error(`Ticket for ${issueReference(trigger)} vanished during a label trigger`);
  }

  if (ticket.stage !== 'failed' && ticket.stage !== 'closed') {
    const reason = IGNORED_REASON_BY_STAGE[ticket.stage];

    return recordIgnored({ trigger, ticketId: ticket.id, reason });
  }

  const review = await findCarriedReview({ db, ticketId: ticket.id });
  const run = await queueRun({ trigger, ticketId: ticket.id, review });

  if (!run) {
    return recordIgnored({ trigger, ticketId: ticket.id, reason: ACTIVE_RUN_REASON });
  }

  await ticketManager.updateOne({ db, ticketId: ticket.id, snapshot: snapshotOf(trigger) });
  await recordTriggerEvent({
    trigger,
    event: {
      ticketId: ticket.id,
      runId: run.id,
      type: 'run_queued',
      message: 'Run queued again after a failure',
    },
    stage: 'queued',
  });

  return 'handled';
};

// The unique (repo_id, issue_number) decides who creates the ticket: a concurrent loser's
// insert waits for the winner's commit, then finds the row under READ COMMITTED.
export const queueTicket = async ({ trigger }: { trigger: Trigger }): Promise<WebhookOutcome> => {
  const { db, repoId, webhook } = trigger;
  const ticket = await ticketManager.createOne({
    db,
    ticket: { repoId, issueNumber: webhook.issue.number, ...snapshotOf(trigger), stage: 'queued' },
  });

  return ticket ? queueNewTicket({ trigger, ticket }) : handleExisting({ trigger });
};
