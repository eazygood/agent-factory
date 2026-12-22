import type { Knex } from 'knex';

import { DEFAULT_TICKET_WATCH } from '../../entities/telegram.ts';
import type { TelegramButton, TelegramContext, TicketWatch } from '../../entities/telegram.ts';
import { encodeAction } from '../../entities/telegram-actions.ts';
import {
  BUTTON_LABELS,
  buildAlreadyStartedText,
  buildRepoNotReadyText,
  labelAddedText,
  TELEGRAM_REPLIES,
} from '../../entities/telegram-messages.ts';
import * as repoManager from '../repo-manager.ts';
import * as telegramDraftManager from '../telegram-draft-manager.ts';
import { writeFactoryLabel } from './issue-write.ts';
import { removeButtonsQuietly } from './remove-buttons-quietly.ts';
import { repoSlugOf } from './repo-lookup.ts';
import { watchForTicket } from './ticket-watch.ts';

type BuildInput = {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  // The "Created issue" message the pressed Start build button sits on.
  messageId: number;
  draftId: number;
  watch?: TicketWatch;
};

export const startBuildButtons = ({ draftId }: { draftId: number }): TelegramButton[][] => [
  [
    {
      text: BUTTON_LABELS.startBuild,
      data: encodeAction({ action: { kind: 'start_build', draftId } }),
    },
  ],
];

// Answers a press that lost the claim, by what the draft is now. The read only picks the reply;
// it never decides a write.
const replyForLostBuildPress = async ({
  db,
  draftId,
}: {
  db: Knex;
  draftId: number;
}): Promise<string> => {
  const draft = await telegramDraftManager.findOne({ db, draftId });

  if (draft?.status !== 'created' || draft.issueNumber === null) {
    return TELEGRAM_REPLIES.noLongerAvailable;
  }

  if (draft.buildStartedAt === null) {
    return TELEGRAM_REPLIES.draftBusy;
  }

  return buildAlreadyStartedText({ issueNumber: draft.issueNumber });
};

// The buttons were removed when the press won, so the reply carries a fresh one.
const refuseBuild = async ({
  db,
  ctx,
  chatId,
  draftId,
  text,
}: Pick<BuildInput, 'db' | 'ctx' | 'chatId' | 'draftId'> & { text: string }) => {
  await telegramDraftManager.updateOneBuildStarted({ db, draftId, started: false });
  await ctx.telegram.sendMessage({ chatId, text, buttons: startBuildButtons({ draftId }) });
};

// Only the press that sets build_started_at reaches GitHub, so one draft gets the label once. A
// refusal clears the mark and the press can be repeated; an unknown answer keeps it, so a lost
// response never becomes a second label request.
export const startBuild = async ({
  db,
  ctx,
  chatId,
  messageId,
  draftId,
  watch = DEFAULT_TICKET_WATCH,
}: BuildInput): Promise<void> => {
  const draft = await telegramDraftManager.updateOneBuildStarted({ db, draftId, started: true });

  if (!draft) {
    await ctx.telegram.sendMessage({ chatId, text: await replyForLostBuildPress({ db, draftId }) });

    return;
  }

  // Before GitHub is called: a failure here must not leave the draft marked started, nothing sent.
  await removeButtonsQuietly({ ctx, chatId, messageId, logFields: { draftId } });

  const repo = await repoManager.findOne({ db, repoId: draft.repoId });
  const { issueNumber } = draft;

  if (!repo || issueNumber === null) {
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.noLongerAvailable });

    return;
  }

  if (repo.status !== 'connected' || repo.installationId === null) {
    const text = buildRepoNotReadyText({ repo: repoSlugOf({ repo }) });

    await refuseBuild({ db, ctx, chatId, draftId, text });

    return;
  }

  const labelWrite = await writeFactoryLabel({
    ctx,
    draftId,
    repo: repoSlugOf({ repo }),
    installationId: repo.installationId,
    issueNumber,
  });

  if (labelWrite.outcome === 'refused') {
    ctx.log.warn({ draftId }, 'github refused to add the label');
    await refuseBuild({ db, ctx, chatId, draftId, text: TELEGRAM_REPLIES.labelRefused });

    return;
  }

  if (labelWrite.outcome === 'unknown') {
    ctx.log.warn({ draftId }, 'label outcome unknown');
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.labelMaybeAdded });

    return;
  }

  ctx.log.info({ draftId, repoId: repo.id, issueNumber }, 'factory label added from telegram');
  await ctx.telegram.sendMessage({ chatId, text: labelAddedText({ issueNumber }) });

  // Not awaited: the update loop must go on while the webhook queues the ticket.
  const pendingWatch = watchForTicket({
    db,
    ctx,
    chatId,
    draftId,
    repoId: repo.id,
    issueNumber,
    watch,
  });

  watch.onWatchStarted?.({ pendingWatch });
};
