import type { Knex } from 'knex';

import type { TelegramButton, TelegramContext } from '../../entities/telegram.ts';
import { encodeAction } from '../../entities/telegram-actions.ts';
import type { TelegramDraft } from '../../entities/telegram-draft.ts';
import { splitIssueText } from '../../entities/telegram-issue-text.ts';
import type { IssueTextRefusal } from '../../entities/telegram-issue-text.ts';
import {
  BUTTON_LABELS,
  draftPreviewText,
  issueCreatedText,
  repoNotReadyText,
  TELEGRAM_REPLIES,
} from '../../entities/telegram-messages.ts';
import * as repoManager from '../repo-manager.ts';
import * as telegramDraftManager from '../telegram-draft-manager.ts';
import { startBuildButtons } from './build-start-manager.ts';
import { moveDraft, replyToLostDraftPress } from './draft-claim.ts';
import { writeIssue } from './issue-write.ts';
import { removeButtonsQuietly } from './remove-buttons-quietly.ts';
import { findSelectedRepo, repoSlugOf } from './repo-lookup.ts';

type DraftInput = { db: Knex; ctx: TelegramContext; chatId: number };
// messageId is the preview the pressed button sits on.
type DraftButtonInput = DraftInput & { messageId: number; draftId: number };

const REFUSAL_REPLIES: Record<IssueTextRefusal, string> = {
  empty: TELEGRAM_REPLIES.emptyIssueText,
  title_too_long: TELEGRAM_REPLIES.titleTooLong,
  body_too_long: TELEGRAM_REPLIES.bodyTooLong,
};

const draftButtons = ({ draftId }: { draftId: number }): TelegramButton[][] => [
  [
    {
      text: BUTTON_LABELS.createIssue,
      data: encodeAction({ action: { kind: 'create_issue', draftId } }),
    },
    {
      text: BUTTON_LABELS.cancel,
      data: encodeAction({ action: { kind: 'cancel_draft', draftId } }),
    },
  ],
];

// The preview echoes the owner's own text back to them; it is the one message that does.
export const startDraft = async ({ db, ctx, chatId, text }: DraftInput & { text: string }) => {
  const repo = await findSelectedRepo({ db, ctx });

  if (!repo) {
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.chooseRepo });

    return;
  }

  const issueText = splitIssueText({ text });

  if ('refusal' in issueText) {
    await ctx.telegram.sendMessage({ chatId, text: REFUSAL_REPLIES[issueText.refusal] });

    return;
  }

  const draft = await telegramDraftManager.createOne({
    db,
    draft: { repoId: repo.id, ...issueText },
  });

  await ctx.telegram.sendMessage({
    chatId,
    text: draftPreviewText({ repo: repoSlugOf({ repo }), ...issueText }),
    buttons: draftButtons({ draftId: draft.id }),
  });
};

export const cancelDraft = async ({ db, ctx, chatId, messageId, draftId }: DraftButtonInput) => {
  const cancelled = await moveDraft({ db, draftId, transition: 'cancel' });

  if (!cancelled) {
    await replyToLostDraftPress({ db, ctx, chatId, draftId });

    return;
  }

  await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.draftCancelled });
  await removeButtonsQuietly({ ctx, chatId, messageId, logFields: { draftId } });
};

const releaseWithReply = async ({
  db,
  ctx,
  chatId,
  draftId,
  text,
}: DraftInput & { draftId: number; text: string }) => {
  await moveDraft({ db, draftId, transition: 'releaseClaim' });
  await ctx.telegram.sendMessage({ chatId, text });
};

const finishCreated = async ({
  db,
  ctx,
  chatId,
  messageId,
  draft,
  repo,
  issue,
}: DraftButtonInput & {
  draft: TelegramDraft;
  repo: string;
  issue: { number: number; url: string };
}) => {
  // Logged before the move: if it throws, this line is the only record of the issue GitHub made.
  ctx.log.info(
    { draftId: draft.id, repoId: draft.repoId, issueNumber: issue.number },
    'issue created from telegram',
  );
  await moveDraft({ db, draftId: draft.id, transition: 'markCreated', issueNumber: issue.number });
  await ctx.telegram.sendMessage({
    chatId,
    text: issueCreatedText({ repo, issueNumber: issue.number, url: issue.url }),
    buttons: startBuildButtons({ draftId: draft.id }),
  });
  await removeButtonsQuietly({ ctx, chatId, messageId, logFields: { draftId: draft.id } });
};

// Only the press that wins pending -> creating reaches GitHub, so one draft opens one issue at
// most. A refusal hands the draft back; an unknown answer keeps it claimed, so a lost response
// never turns into a second issue. The reads before the claim only pick a reply, and a draft is
// claimed only once the repo is known to be ready, so a failed read never strands it in creating.
export const createIssue = async (input: DraftButtonInput): Promise<void> => {
  const { db, ctx, chatId, messageId, draftId } = input;
  const pending = await telegramDraftManager.findOne({ db, draftId });

  if (pending?.status !== 'pending') {
    await replyToLostDraftPress({ db, ctx, chatId, draftId });

    return;
  }

  const repo = await repoManager.findOne({ db, repoId: pending.repoId });

  if (repo?.status !== 'connected' || repo.installationId === null) {
    const text = repo
      ? repoNotReadyText({ repo: repoSlugOf({ repo }) })
      : TELEGRAM_REPLIES.noLongerAvailable;

    await ctx.telegram.sendMessage({ chatId, text });

    return;
  }

  const draft = await moveDraft({ db, draftId, transition: 'claimForCreate' });

  if (!draft) {
    await replyToLostDraftPress({ db, ctx, chatId, draftId });

    return;
  }

  const slug = repoSlugOf({ repo });
  const issueWrite = await writeIssue({
    ctx,
    draft,
    repo: slug,
    installationId: repo.installationId,
  });

  if (issueWrite.outcome === 'refused') {
    ctx.log.warn({ draftId }, 'github refused to create the issue');
    await releaseWithReply({ db, ctx, chatId, draftId, text: TELEGRAM_REPLIES.githubRefused });

    return;
  }

  if (issueWrite.outcome === 'unknown') {
    ctx.log.warn({ draftId }, 'issue creation outcome unknown');
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.issueMaybeCreated });
    await removeButtonsQuietly({ ctx, chatId, messageId, logFields: { draftId } });

    return;
  }

  await finishCreated({ ...input, draft, repo: slug, issue: issueWrite });
};
