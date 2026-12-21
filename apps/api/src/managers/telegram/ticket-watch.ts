import type { Knex } from 'knex';
import { setTimeout as sleep } from 'node:timers/promises';

import type { TelegramContext, TicketWatch } from '../../entities/telegram.ts';
import { buildQueuedText, noTicketYetText } from '../../entities/telegram-messages.ts';
import * as ticketManager from '../ticket-manager.ts';
import { errorNameOf } from './error-name.ts';

type WatchInput = {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  repoId: number;
  issueNumber: number;
  watch: TicketWatch;
};

// The last look comes after the deadline, so a ticket queued during the final wait is still seen.
const pollForTicket = async ({ db, ctx, chatId, repoId, issueNumber, watch }: WatchInput) => {
  const deadline = Date.now() + watch.timeoutMs;

  for (;;) {
    if (await ticketManager.findOneByIssue({ db, repoId, issueNumber })) {
      await ctx.telegram.sendMessage({ chatId, text: buildQueuedText({ issueNumber }) });

      return;
    }

    if (Date.now() >= deadline) {
      await ctx.telegram.sendMessage({ chatId, text: noTicketYetText({ issueNumber }) });

      return;
    }

    await sleep(watch.intervalMs);
  }
};

// Runs beside the update loop, so it never rejects: nobody awaits it, and an unhandled rejection
// would end the bot. A failure is logged by class name and ends only this watch.
export const watchForTicket = async ({
  draftId,
  ...input
}: WatchInput & { draftId: number }): Promise<void> => {
  try {
    await pollForTicket(input);
  } catch (error) {
    input.ctx.log.error({ draftId, errorName: errorNameOf({ error }) }, 'ticket watch failed');
  }
};
