import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { TelegramContext } from '../../entities/telegram.ts';
import { encodeAction } from '../../entities/telegram-actions.ts';
import {
  openTicketsText,
  repoSelectedText,
  TELEGRAM_REPLIES,
} from '../../entities/telegram-messages.ts';
import * as repoManager from '../repo-manager.ts';
import * as telegramStateManager from '../telegram-state-manager.ts';
import * as ticketManager from '../ticket-manager.ts';
import { findSelectedRepo, repoSlugOf } from './repo-lookup.ts';

const OPEN_STAGES: readonly TicketStage[] = ['failed', 'queued', 'in_progress', 'review'];
const FAILED_STAGE: TicketStage = 'failed';
const COMMAND_PREFIX = '/';
// Telegram may append the bot's name to a command picked from its menu: /status@factory_bot.
const BOT_NAME_SEPARATOR = '@';
const WHITESPACE = /\s+/;

type CommandInput = { db: Knex; ctx: TelegramContext; chatId: number };

export const isCommand = ({ text }: { text: string }): boolean =>
  text.trimStart().startsWith(COMMAND_PREFIX);

const commandNameOf = ({ text }: { text: string }): string => {
  const [word = ''] = text.trim().split(WHITESPACE);
  const [name = ''] = word.split(BOT_NAME_SEPARATOR);

  return name.toLowerCase();
};

export const sendHelp = ({ ctx, chatId }: CommandInput): Promise<void> =>
  ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.help });

const listRepos = async ({ db, ctx, chatId }: CommandInput): Promise<void> => {
  const repos = (await repoManager.findMany({ db })).filter((repo) => repo.status === 'connected');

  if (repos.length === 0) {
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.noConnectedRepos });

    return;
  }

  const buttons = repos.map((repo) => [
    {
      text: repoSlugOf({ repo }),
      data: encodeAction({ action: { kind: 'select_repo', repoId: repo.id } }),
    },
  ]);

  await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.pickRepo, buttons });
};

// Numbers and stages only: a ticket's title is the issue's text and stays off Telegram.
const showStatus = async ({ db, ctx, chatId }: CommandInput): Promise<void> => {
  const repo = await findSelectedRepo({ db, ctx });

  if (!repo) {
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.chooseRepo });

    return;
  }

  const tickets = (await ticketManager.findMany({ db, repoId: repo.id }))
    .filter((ticket) => OPEN_STAGES.includes(ticket.stage))
    .sort((a, b) => Number(b.stage === FAILED_STAGE) - Number(a.stage === FAILED_STAGE))
    .map(({ issueNumber, stage }) => ({ issueNumber, stage }));

  await ctx.telegram.sendMessage({
    chatId,
    text: openTicketsText({ repo: repoSlugOf({ repo }), tickets }),
  });
};

const COMMANDS: Record<string, (input: CommandInput) => Promise<void>> = {
  '/repo': listRepos,
  '/status': showStatus,
};

export const runCommand = ({ db, ctx, chatId, text }: CommandInput & { text: string }) => {
  const command = COMMANDS[commandNameOf({ text })] ?? sendHelp;

  return command({ db, ctx, chatId });
};

// The button data is checked like any input: only a repo that is connected now may be stored.
export const selectRepo = async ({
  db,
  ctx,
  chatId,
  repoId,
}: CommandInput & { repoId: number }): Promise<void> => {
  const repo = await repoManager.findOne({ db, repoId });

  if (repo?.status !== 'connected') {
    await ctx.telegram.sendMessage({ chatId, text: TELEGRAM_REPLIES.repoNotConnected });

    return;
  }

  await telegramStateManager.updateOne({ db, patch: { selectedRepoId: repo.id } });
  await ctx.telegram.sendMessage({
    chatId,
    text: repoSelectedText({ repo: repoSlugOf({ repo }) }),
  });
};
