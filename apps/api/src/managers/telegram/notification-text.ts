import type { Knex } from 'knex';

import type { TicketEvent } from '../../entities/event.ts';
import type { Run } from '../../entities/run.ts';
import type { TelegramButton, TelegramContext } from '../../entities/telegram.ts';
import { isPlainDnsName } from '../../entities/gate-protocol.ts';
import {
  hostAskNotificationText,
  pullRequestNotificationText,
  runFailedNotificationText,
} from '../../entities/telegram-notification-messages.ts';
import type { NotificationFacts } from '../../entities/telegram-notification-messages.ts';
import * as networkRequestManager from '../network-request-manager.ts';
import * as repoManager from '../repo-manager.ts';
import * as runManager from '../run-manager.ts';
import * as ticketManager from '../ticket-manager.ts';
import { isConflictResolvable } from '../conflict-run-manager.ts';
import { isTicketRetryable } from '../ticket-retry-manager.ts';
import { conflictButtons } from './conflict-button-manager.ts';
import { hostButtons } from './host-decision-manager.ts';
import { repoSlugOf } from './repo-lookup.ts';
import { retryButtons } from './ticket-retry-button-manager.ts';

export type Notification = { text: string; buttons?: TelegramButton[][] };

// The pull request number comes from the run the event belongs to, so a retried ticket's second
// pull request event names the pull request of its own run.
const factsOf = async ({
  db,
  ctx,
  event,
  run,
}: {
  db: Knex;
  ctx: TelegramContext;
  event: TicketEvent;
  run: Run | null;
}): Promise<NotificationFacts | null> => {
  const ticket = await ticketManager.findOne({ db, ticketId: event.ticketId });
  const repo = ticket ? await repoManager.findOne({ db, repoId: ticket.repoId }) : null;

  if (!ticket || !repo) {
    return null;
  }

  return {
    simulated: event.simulated,
    repo: repoSlugOf({ repo }),
    issueNumber: ticket.issueNumber,
    pullRequestNumber: run?.pullRequestNumber ?? null,
    ticketId: ticket.id,
    dashboardUrl: ctx.dashboardUrl,
  };
};

// Try again follows the ticket as it is now, not as it was when the run failed: the owner may
// have queued it from the dashboard in between.
const isTryAgainOffered = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<boolean> => {
  const ticket = await ticketManager.findOne({ db, ticketId });
  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  return (
    ticket !== null &&
    isTicketRetryable({ stage: ticket.stage, latestRunAgent: latestRun?.agent ?? null })
  );
};

// Checked as the message is built, as Try again is: the conflict may be gone by now.
const isResolveOffered = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<boolean> => {
  const ticket = await ticketManager.findOne({ db, ticketId });
  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  return (
    ticket !== null &&
    isConflictResolvable({
      stage: ticket.stage,
      hasMergeConflicts: ticket.hasMergeConflicts,
      latestRunAgent: latestRun?.agent ?? null,
    })
  );
};

// Null once the request is answered, or for a name that could put other text in the message.
const hostAskOf = async ({
  db,
  facts,
  event,
}: {
  db: Knex;
  facts: NotificationFacts;
  event: TicketEvent;
}): Promise<Notification | null> => {
  const id = Number(event.payload?.requestId);
  const request = Number.isSafeInteger(id) ? await networkRequestManager.findOne({ db, id }) : null;

  if (request?.status !== 'pending' || !isPlainDnsName({ name: request.host })) {
    return null;
  }

  return {
    text: hostAskNotificationText({ facts, host: request.host }),
    buttons: hostButtons({ requestId: request.id }),
  };
};

// Null when the event is not worth a message: a run that succeeded, or a ticket that is gone.
export const buildNotification = async ({
  db,
  ctx,
  event,
}: {
  db: Knex;
  ctx: TelegramContext;
  event: TicketEvent;
}): Promise<Notification | null> => {
  const run = event.runId === null ? null : await runManager.findOne({ db, runId: event.runId });
  const facts = await factsOf({ db, ctx, event, run });

  if (!facts) {
    return null;
  }

  if (event.type === 'host_refused') {
    return hostAskOf({ db, facts, event });
  }

  const pullRequestText = pullRequestNotificationText({ facts, type: event.type });

  if (pullRequestText !== null) {
    if (
      event.type === 'pull_request_conflicted' &&
      (await isResolveOffered({ db, ticketId: facts.ticketId }))
    ) {
      return { text: pullRequestText, buttons: conflictButtons({ ticketId: facts.ticketId }) };
    }

    return { text: pullRequestText };
  }

  if (event.type !== 'run_finished' || run?.status !== 'failed') {
    return null;
  }

  const text = runFailedNotificationText({ facts, reason: event.message });

  if (!(await isTryAgainOffered({ db, ticketId: facts.ticketId }))) {
    return { text };
  }

  return { text, buttons: retryButtons({ ticketId: facts.ticketId }) };
};
