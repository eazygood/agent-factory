import type { Knex } from 'knex';

import { DEFAULT_TICKET_WATCH } from '../../entities/telegram.ts';
import type {
  TelegramContext,
  TelegramSender,
  TelegramUpdate,
  TicketWatch,
} from '../../entities/telegram.ts';
import { decodeAction } from '../../entities/telegram-actions.ts';
import { TELEGRAM_REPLIES } from '../../entities/telegram-messages.ts';
import * as telegramUpdateManager from '../telegram-update-manager.ts';
import { startBuild } from './build-start-manager.ts';
import { isCommand, runCommand, selectRepo, sendHelp } from './command-manager.ts';
import { fixChecks } from './check-fix-button-manager.ts';
import { resolveConflicts } from './conflict-button-manager.ts';
import { errorDetailsOf, errorNameOf } from './error-name.ts';
import { decideHost } from './host-decision-manager.ts';
import { cancelDraft, createIssue, startDraft } from './issue-draft-manager.ts';
import { retryTicket } from './ticket-retry-button-manager.ts';

type ButtonUpdate = Extract<TelegramUpdate, { kind: 'button' }>;
type RouteInput = { db: Knex; ctx: TelegramContext; chatId: number; watch: TicketWatch };

// Checked on every update, buttons included: a forwarded or shared button must not let anyone
// else act, and a group chat would show the bot's replies to its members.
const isOwnerInPrivate = ({
  ctx,
  sender,
}: {
  ctx: TelegramContext;
  sender: TelegramSender;
}): boolean => sender.userId === ctx.allowedUserId && sender.isPrivateChat;

// Telegram refuses to answer a press it delivers late, such as one made while the bot was down.
// That only leaves the owner's spinner running, so it must not drop the press itself.
const answerPress = async ({
  ctx,
  updateId,
  callbackQueryId,
}: {
  ctx: TelegramContext;
  updateId: number;
  callbackQueryId: string;
}) => {
  try {
    await ctx.telegram.answerButton({ callbackQueryId });
  } catch (error) {
    ctx.log.warn({ updateId, ...errorDetailsOf({ error }) }, 'telegram button answer failed');
  }
};

const routePress = async ({
  db,
  ctx,
  chatId,
  watch,
  update,
}: RouteInput & { update: ButtonUpdate }) => {
  // Answered first, so the owner's client stops its spinner whatever the action does next.
  await answerPress({ ctx, updateId: update.updateId, callbackQueryId: update.callbackQueryId });

  const action = decodeAction({ data: update.data });
  const { messageId } = update;

  if (action?.kind === 'create_issue') {
    return createIssue({ db, ctx, chatId, messageId, draftId: action.draftId });
  }

  if (action?.kind === 'cancel_draft') {
    return cancelDraft({ db, ctx, chatId, messageId, draftId: action.draftId });
  }

  if (action?.kind === 'start_build') {
    return startBuild({ db, ctx, chatId, messageId, draftId: action.draftId, watch });
  }

  if (action?.kind === 'select_repo') {
    return selectRepo({ db, ctx, chatId, repoId: action.repoId });
  }

  if (action?.kind === 'retry_ticket') {
    return retryTicket({ db, ctx, chatId, messageId, ticketId: action.ticketId });
  }

  if (action?.kind === 'resolve_conflicts') {
    return resolveConflicts({ db, ctx, chatId, messageId, ticketId: action.ticketId });
  }

  if (action?.kind === 'fix_checks') {
    return fixChecks({ db, ctx, chatId, messageId, ticketId: action.ticketId });
  }

  if (action?.kind === 'allow_host' || action?.kind === 'deny_host') {
    const decision = action.kind === 'allow_host' ? 'allowed' : 'denied';

    return decideHost({ db, ctx, chatId, messageId, requestId: action.requestId, decision });
  }

  return ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.noLongerAvailable });
};

const routeUpdate = ({
  db,
  ctx,
  chatId,
  watch,
  update,
}: RouteInput & { update: TelegramUpdate }) => {
  if (update.kind === 'button') {
    return routePress({ db, ctx, chatId, watch, update });
  }

  if (update.kind === 'other') {
    return sendHelp({ db, ctx, chatId });
  }

  if (isCommand({ text: update.text })) {
    return runCommand({ db, ctx, chatId, text: update.text });
  }

  return startDraft({ db, ctx, chatId, text: update.text });
};

const replySomethingWentWrong = async ({
  ctx,
  chatId,
  updateId,
}: {
  ctx: TelegramContext;
  chatId: number;
  updateId: number;
}) => {
  try {
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.somethingWentWrong });
  } catch (error) {
    ctx.log.error({ updateId, errorName: errorNameOf({ error }) }, 'telegram error reply failed');
  }
};

// A handler's failure ends with that update: it is logged by class name, the owner is told, and
// the next update is handled as usual. The update id is stored first, so a redelivery is skipped.
export const handleUpdate = async ({
  db,
  ctx,
  update,
  watch = DEFAULT_TICKET_WATCH,
}: {
  db: Knex;
  ctx: TelegramContext;
  update: TelegramUpdate;
  watch?: TicketWatch;
}): Promise<void> => {
  const { updateId, sender } = update;

  if (!sender || !isOwnerInPrivate({ ctx, sender })) {
    const userId = sender?.userId ?? null;
    const chatId = sender?.chatId ?? null;

    ctx.log.info({ updateId, userId, chatId }, 'telegram update not from the owner ignored');

    return;
  }

  if (!(await telegramUpdateManager.createOne({ db, updateId }))) {
    return;
  }

  const { chatId } = sender;

  try {
    await routeUpdate({ db, ctx, chatId, watch, update });
  } catch (error) {
    ctx.log.error(
      { updateId, errorName: errorNameOf({ error }) },
      'telegram update handler failed',
    );
    await replySomethingWentWrong({ ctx, chatId, updateId });
  }
};
