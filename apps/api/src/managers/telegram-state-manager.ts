import type { Knex } from 'knex';

import type { TelegramState, TelegramStatePatch } from '../entities/telegram-state.ts';
import * as telegramStateRepository from '../repositories/telegram-state-repository.ts';

// The one way other managers reach the bot's single settings row, so the table has a single owner
// even while every call only passes through.
export const findOne = ({ db }: { db: Knex }): Promise<TelegramState> =>
  telegramStateRepository.findOne({ db });

export const updateOne = ({ db, patch }: { db: Knex; patch: TelegramStatePatch }): Promise<void> =>
  telegramStateRepository.updateOne({ db, patch });
