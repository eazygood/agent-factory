import type { Knex } from 'knex';

import type {
  NewTelegramDraft,
  TelegramDraft,
  TelegramDraftStatus,
} from '../entities/telegram-draft.ts';
import * as telegramDraftRepository from '../repositories/telegram-draft-repository.ts';

// The one way other managers reach issue drafts, so the table has a single owner even while every
// call only passes through.
export const createOne = ({
  db,
  draft,
}: {
  db: Knex;
  draft: NewTelegramDraft;
}): Promise<TelegramDraft> => telegramDraftRepository.createOne({ db, draft });

export const findOne = ({
  db,
  draftId,
}: {
  db: Knex;
  draftId: number;
}): Promise<TelegramDraft | null> => telegramDraftRepository.findOne({ db, draftId });

// Null means the draft was not in `from`, so another press moved it first or it is gone.
export const updateOneStatus = ({
  db,
  draftId,
  from,
  to,
  issueNumber,
}: {
  db: Knex;
  draftId: number;
  from: TelegramDraftStatus;
  to: TelegramDraftStatus;
  issueNumber?: number;
}): Promise<TelegramDraft | null> =>
  telegramDraftRepository.updateOneStatus({ db, draftId, from, to, issueNumber });

// Null means nothing changed: a build was already started (or not started, when clearing), or the
// draft is not `created`.
export const updateOneBuildStarted = ({
  db,
  draftId,
  started,
}: {
  db: Knex;
  draftId: number;
  started: boolean;
}): Promise<TelegramDraft | null> =>
  telegramDraftRepository.updateOneBuildStarted({ db, draftId, started });

export const deleteManyOlderThan = ({ db, days }: { db: Knex; days: number }): Promise<number> =>
  telegramDraftRepository.deleteManyOlderThan({ db, days });
