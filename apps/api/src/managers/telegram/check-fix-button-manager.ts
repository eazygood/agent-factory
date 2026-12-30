import type { Knex } from 'knex';

import type { TelegramButton, TelegramContext } from '../../entities/telegram.ts';
import { encodeAction } from '../../entities/telegram-actions.ts';
import {
  BUTTON_LABELS,
  CHECK_FIX_REFUSAL_REPLIES,
  TELEGRAM_REPLIES,
} from '../../entities/telegram-messages.ts';
import type { CheckFixResult } from '../check-fix-manager.ts';
import { requestCheckFix } from '../check-fix-manager.ts';
import { TicketNotFoundError } from '../../errors/errors.ts';
import { removeButtonsQuietly } from './remove-buttons-quietly.ts';

export const fixChecksButtons = ({ ticketId }: { ticketId: number }): TelegramButton[][] => [
  [
    {
      text: BUTTON_LABELS.fixChecks,
      data: encodeAction({ action: { kind: 'fix_checks', ticketId } }),
    },
  ],
];

// The dashboard's own request, with the same refusals; a press only picks the actor.
export const fixChecks = async ({
  db,
  ctx,
  chatId,
  messageId,
  ticketId,
}: {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  messageId: number;
  ticketId: number;
}): Promise<void> => {
  let result: CheckFixResult;

  try {
    result = await requestCheckFix({ db, ticketId, source: 'telegram' });
  } catch (error) {
    if (!(error instanceof TicketNotFoundError)) {
      throw error;
    }

    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.ticketNotFound });

    return;
  }

  if (!result.queued) {
    await ctx.telegram.sendMessage({ chatId, text: CHECK_FIX_REFUSAL_REPLIES[result.refusal] });

    return;
  }

  ctx.log.info({ ticketId, runId: result.runId }, 'check fix queued from telegram');
  // After the run is queued: a failure here must not hide that it was.
  await removeButtonsQuietly({ ctx, chatId, messageId, logFields: { ticketId } });
  await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.checkFixQueued });
};
