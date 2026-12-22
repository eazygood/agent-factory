import type { Knex } from 'knex';

import { GITHUB_URL } from '../../entities/github-url.ts';
import type { TelegramButton, TelegramContext } from '../../entities/telegram.ts';
import type { TelegramDraft, TelegramDraftStatus } from '../../entities/telegram-draft.ts';
import { issueAlreadyCreatedText, TELEGRAM_REPLIES } from '../../entities/telegram-messages.ts';
import * as repoManager from '../repo-manager.ts';
import * as telegramDraftManager from '../telegram-draft-manager.ts';
import { startBuildButtons } from './build-start-manager.ts';
import { repoSlugOf } from './repo-lookup.ts';

type LostPressReply = { text: string; buttons?: TelegramButton[][] };

// The only moves a draft makes. The status update accepts any pair, so this list is the graph:
// a press claims pending -> creating, and only the press that claimed it moves it on.
const DRAFT_TRANSITIONS = {
  claimForCreate: { from: 'pending', to: 'creating' },
  releaseClaim: { from: 'creating', to: 'pending' },
  markCreated: { from: 'creating', to: 'created' },
  cancel: { from: 'pending', to: 'cancelled' },
} as const satisfies Record<string, { from: TelegramDraftStatus; to: TelegramDraftStatus }>;

export type DraftTransition = keyof typeof DRAFT_TRANSITIONS;

// Null means the draft was not where the transition starts: another press moved it, or it is gone.
export const moveDraft = ({
  db,
  draftId,
  transition,
  issueNumber,
}: {
  db: Knex;
  draftId: number;
  transition: DraftTransition;
  issueNumber?: number;
}): Promise<TelegramDraft | null> =>
  telegramDraftManager.updateOneStatus({
    db,
    draftId,
    ...DRAFT_TRANSITIONS[transition],
    issueNumber,
  });

// Built from the stored repo and number: the created issue's URL is not kept.
const issueLinkOf = ({
  owner,
  name,
  issueNumber,
}: {
  owner: string;
  name: string;
  issueNumber: number;
}) => `${GITHUB_URL}/${owner}/${name}/issues/${issueNumber}`;

// A draft whose build has not started gets its Start build button again: the message that carried
// it may never have arrived.
const createdReply = async ({
  db,
  draft,
}: {
  db: Knex;
  draft: TelegramDraft;
}): Promise<LostPressReply> => {
  const repo = await repoManager.findOne({ db, repoId: draft.repoId });

  if (!repo || draft.issueNumber === null) {
    return { text: TELEGRAM_REPLIES.noLongerAvailable };
  }

  const text = issueAlreadyCreatedText({
    repo: repoSlugOf({ repo }),
    issueNumber: draft.issueNumber,
    url: issueLinkOf({ owner: repo.owner, name: repo.name, issueNumber: draft.issueNumber }),
  });

  return draft.buildStartedAt === null
    ? { text, buttons: startBuildButtons({ draftId: draft.id }) }
    : { text };
};

const replyForLostDraftPress = async ({
  db,
  draftId,
}: {
  db: Knex;
  draftId: number;
}): Promise<LostPressReply> => {
  const draft = await telegramDraftManager.findOne({ db, draftId });

  if (!draft || draft.status === 'cancelled') {
    return { text: TELEGRAM_REPLIES.noLongerAvailable };
  }

  if (draft.status === 'created') {
    return createdReply({ db, draft });
  }

  if (draft.status === 'creating') {
    return { text: TELEGRAM_REPLIES.issueMaybeCreated };
  }

  // Pending again: a press that claimed it was refused between this press's update and this read.
  return { text: TELEGRAM_REPLIES.draftBusy };
};

// Answers a Create or Cancel press that found the draft already moved, by what the draft is now.
// The read comes after the failed update and only picks the reply; it never decides a write.
export const replyToLostDraftPress = async ({
  db,
  ctx,
  chatId,
  draftId,
}: {
  db: Knex;
  ctx: TelegramContext;
  chatId: number;
  draftId: number;
}): Promise<void> => {
  const reply = await replyForLostDraftPress({ db, draftId });

  await ctx.telegram.sendMessage({ chatId, ...reply });
};
