import type { Knex } from 'knex';

import { withTransaction } from '../../adapters/postgres-adapter.ts';
import {
  TELEGRAM_HOST_ALLOWED_MESSAGE,
  TELEGRAM_HOST_DENIED_MESSAGE,
} from '../../entities/network-request.ts';
import type { NetworkDecision, NetworkRequest } from '../../entities/network-request.ts';
import type { TelegramButton, TelegramContext } from '../../entities/telegram.ts';
import { encodeAction } from '../../entities/telegram-actions.ts';
import {
  BUTTON_LABELS,
  RETRY_REFUSAL_REPLIES,
  TELEGRAM_REPLIES,
} from '../../entities/telegram-messages.ts';
import { TELEGRAM_ACTOR } from '../../entities/ticket-retry.ts';
import * as networkRequestManager from '../network-request-manager.ts';
import * as runManager from '../run-manager.ts';
import { retryFailedTicket } from '../ticket-retry-manager.ts';
import * as timelineManager from '../timeline-manager.ts';
import { removeButtonsQuietly } from './remove-buttons-quietly.ts';

export const hostButtons = ({ requestId }: { requestId: number }): TelegramButton[][] => [
  [
    {
      text: BUTTON_LABELS.allowHost,
      data: encodeAction({ action: { kind: 'allow_host', requestId } }),
    },
    {
      text: BUTTON_LABELS.denyHost,
      data: encodeAction({ action: { kind: 'deny_host', requestId } }),
    },
  ],
];

// The answer and its event land together. Null means the request was already answered.
const decide = ({
  db,
  requestId,
  decision,
}: {
  db: Knex;
  requestId: number;
  decision: NetworkDecision;
}): Promise<NetworkRequest | null> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const request = await networkRequestManager.decideOne({
        db: trx,
        id: requestId,
        status: decision,
        decidedBy: TELEGRAM_ACTOR,
      });

      if (!request) {
        return null;
      }

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: request.ticketId,
          runId: request.runId,
          actor: TELEGRAM_ACTOR,
          type: 'host_decided',
          message:
            decision === 'allowed' ? TELEGRAM_HOST_ALLOWED_MESSAGE : TELEGRAM_HOST_DENIED_MESSAGE,
          simulated: false,
          payload: { requestId },
        },
      });

      return request;
    },
  });

// A run still going picks the grant up by itself; a failed one is queued as Try again would.
const retryIfFailed = async ({
  db,
  ctx,
  chatId,
  ticketId,
}: {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  ticketId: number;
}): Promise<void> => {
  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  if (latestRun?.status !== 'failed') {
    return;
  }

  const result = await retryFailedTicket({ db, ticketId, source: 'telegram' });
  const text = result.queued ? TELEGRAM_REPLIES.queuedAgain : RETRY_REFUSAL_REPLIES[result.refusal];

  await ctx.telegram.sendMessage({ chatId, text });
};

export const decideHost = async ({
  db,
  ctx,
  chatId,
  messageId,
  requestId,
  decision,
}: {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  // The ask the pressed button sits on.
  messageId: number;
  requestId: number;
  decision: NetworkDecision;
}): Promise<void> => {
  const request = await decide({ db, requestId, decision });

  if (!request) {
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.alreadyDecided });

    return;
  }

  await removeButtonsQuietly({ ctx, chatId, messageId, logFields: { requestId } });

  const reply = decision === 'allowed' ? TELEGRAM_REPLIES.hostAllowed : TELEGRAM_REPLIES.hostDenied;

  await ctx.telegram.sendMessage({ chatId, text: reply });

  if (decision === 'allowed') {
    await retryIfFailed({ db, ctx, chatId, ticketId: request.ticketId });
  }
};
