import type { Knex } from 'knex';

import type { TelegramButton, TelegramContext } from '../../entities/telegram.ts';
import { encodeAction } from '../../entities/telegram-actions.ts';
import {
  BUTTON_LABELS,
  RETRY_REFUSAL_REPLIES,
  TELEGRAM_REPLIES,
} from '../../entities/telegram-messages.ts';
import type { RetryResult } from '../../entities/ticket-retry.ts';
import { TicketNotFoundError } from '../../errors/errors.ts';
import { retryFailedTicket } from '../ticket-retry-manager.ts';
import { removeButtonsQuietly } from './remove-buttons-quietly.ts';

type RetryInput = {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  // The failure notification the pressed Try again button sits on.
  messageId: number;
  ticketId: number;
};

export const retryButtons = ({ ticketId }: { ticketId: number }): TelegramButton[][] => [
  [
    {
      text: BUTTON_LABELS.tryAgain,
      data: encodeAction({ action: { kind: 'retry_ticket', ticketId } }),
    },
  ],
];

// The dashboard's own retry, with the same refusals; a press only picks the actor.
export const retryTicket = async ({
  db,
  ctx,
  chatId,
  messageId,
  ticketId,
}: RetryInput): Promise<void> => {
  let result: RetryResult;

  try {
    result = await retryFailedTicket({ db, ticketId, source: 'telegram' });
  } catch (error) {
    if (!(error instanceof TicketNotFoundError)) {
      throw error;
    }

    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.ticketNotFound });

    return;
  }

  if (!result.queued) {
    await ctx.telegram.sendMessage({ chatId, text: RETRY_REFUSAL_REPLIES[result.refusal] });

    return;
  }

  ctx.log.info({ ticketId, runId: result.runId }, 'ticket queued again from telegram');
  // After the run is queued: a failure here must not hide that it was.
  await removeButtonsQuietly({ ctx, chatId, messageId, logFields: { ticketId } });
  await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.queuedAgain });
};
