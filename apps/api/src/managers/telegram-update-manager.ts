import type { Knex } from 'knex';

import * as telegramUpdateRepository from '../repositories/telegram-update-repository.ts';

// The one way other managers reach handled Telegram updates, so the table has a single owner even
// while every call only passes through.
// False means the update id was already stored, so it was handled before.
export const createOne = ({ db, updateId }: { db: Knex; updateId: number }): Promise<boolean> =>
  telegramUpdateRepository.createOne({ db, updateId });

export const deleteManyOlderThan = ({ db, days }: { db: Knex; days: number }): Promise<number> =>
  telegramUpdateRepository.deleteManyOlderThan({ db, days });
