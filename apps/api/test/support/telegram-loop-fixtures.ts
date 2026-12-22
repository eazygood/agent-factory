import type { Knex } from 'knex';
import { vi } from 'vitest';

import type {
  TelegramContext,
  TelegramGithubPort,
  TelegramPort,
  TelegramUpdate,
} from '../../src/entities/telegram.ts';
import { runUpdateLoop } from '../../src/telegram-bot/telegram-loops.ts';
import { createFakeTelegramPort } from './fake-telegram-port.ts';
import { recordingLogger } from './headless-worker-fixtures.ts';

export const OWNER_USER_ID = 5_550_001;
export const STRANGER_USER_ID = 5_550_002;
// A stranger's update is ignored before the router touches the database, so no pool is needed.
const NO_DATABASE = {} as Knex;

type UpdateSpec = { userId: number; updateId: number };
export const updateFrom = ({ userId, updateId }: UpdateSpec): TelegramUpdate => ({
  updateId,
  kind: 'text',
  sender: { userId, chatId: userId, isPrivateChat: true },
  text: 'hello',
});

export const setupUpdateLoop = () => {
  const controller = new AbortController();
  const logger = recordingLogger();
  const getUpdates = vi.fn<TelegramPort['getUpdates']>();
  const ctx: TelegramContext = {
    telegram: { ...createFakeTelegramPort().telegram, getUpdates },
    github: {} as TelegramGithubPort,
    allowedUserId: OWNER_USER_ID,
    dashboardUrl: null,
    defaultRepo: null,
    log: logger,
  };
  const runLoop = ({ backoffMs, db = NO_DATABASE }: { backoffMs: number; db?: Knex }) =>
    runUpdateLoop({ db, ctx, signal: controller.signal, backoffMs });
  // The call that ends a test: it stops the loop from inside and answers with nothing.
  const endLoop = () => {
    controller.abort();
    return Promise.resolve([]);
  };
  const offsets = () => getUpdates.mock.calls.map(([{ offset }]) => offset);

  return { controller, logger, getUpdates, runLoop, endLoop, offsets };
};
