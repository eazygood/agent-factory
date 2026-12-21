import type { Knex } from 'knex';

import type {
  TelegramContext,
  TelegramSender,
  TelegramUpdate,
  TicketWatch,
} from '../../src/entities/telegram.ts';
import { telegramManager } from '../../src/managers/index.ts';
import { createFakeGithubIssues } from './fake-github-issues.ts';
import type { ScriptedCreate, ScriptedLabelWrite } from './fake-github-issues.ts';
import { createFakeTelegramPort } from './fake-telegram-port.ts';
import { recordingLogger } from './headless-worker-fixtures.ts';

export const OWNER_USER_ID = 5_550_001;
export const STRANGER_USER_ID = 5_550_002;
export const GROUP_CHAT_ID = -1_001_234;
export const PREVIEW_MESSAGE_ID = 900;
export const DASHBOARD_URL = 'http://localhost:5173';
// A test that wants the watch to give up passes a short timeout; the rest finish it by queueing a
// ticket, so no test waits out a timer.
export const WATCH_TIMEOUT_MS = 3_000;
export const WATCH_INTERVAL_MS = 5;

export const OWNER: TelegramSender = {
  userId: OWNER_USER_ID,
  chatId: OWNER_USER_ID,
  isPrivateChat: true,
};

type HarnessOptions = {
  db: Knex;
  creates?: ScriptedCreate[];
  labelWrites?: ScriptedLabelWrite[];
  mintFails?: boolean;
  defaultRepo?: TelegramContext['defaultRepo'];
  watch?: Partial<Pick<TicketWatch, 'timeoutMs' | 'intervalMs'>>;
};

// One bot with fake Telegram and GitHub ports. Each sent update gets the next update id unless the
// test names one, which is how a redelivery is simulated.
export const createBotHarness = ({
  db,
  creates,
  labelWrites,
  mintFails,
  defaultRepo = null,
  watch = {},
}: HarnessOptions) => {
  const port = createFakeTelegramPort();
  const githubIssues = createFakeGithubIssues({ creates, labelWrites, mintFails });
  // Every ticket watch a press started, so a test can wait for exactly that watch.
  const watches: Promise<void>[] = [];
  const ticketWatch: TicketWatch = {
    timeoutMs: WATCH_TIMEOUT_MS,
    intervalMs: WATCH_INTERVAL_MS,
    ...watch,
    onWatchStarted: ({ pendingWatch }) => {
      watches.push(pendingWatch);
    },
  };
  const logger = recordingLogger();
  const ctx: TelegramContext = {
    telegram: port.telegram,
    github: githubIssues.github,
    allowedUserId: OWNER_USER_ID,
    dashboardUrl: DASHBOARD_URL,
    defaultRepo,
    log: logger,
  };
  let lastUpdateId = 0;
  let lastCallbackId = 0;

  const nextUpdateId = (): number => {
    lastUpdateId += 1;

    return lastUpdateId;
  };

  const handle = ({ update }: { update: TelegramUpdate }) =>
    telegramManager.updateRouterManager.handleUpdate({ db, ctx, update, watch: ticketWatch });

  const settleWatches = async (): Promise<void> => {
    await Promise.all(watches);
  };

  const sendText = ({
    text,
    sender = OWNER,
    updateId = nextUpdateId(),
  }: {
    text: string;
    sender?: TelegramSender;
    updateId?: number;
  }) => handle({ update: { updateId, kind: 'text', sender, text } });

  const press = ({
    data,
    sender = OWNER,
    messageId = PREVIEW_MESSAGE_ID,
  }: {
    data: string;
    sender?: TelegramSender;
    messageId?: number;
  }) => {
    lastCallbackId += 1;

    return handle({
      update: {
        updateId: nextUpdateId(),
        kind: 'button',
        sender,
        data,
        callbackQueryId: `callback-${lastCallbackId}`,
        messageId,
      },
    });
  };

  const lastReply = () => port.sent.at(-1);

  // The button data of the newest message, row by row, as the owner would see it.
  const lastButtonData = (): string[] =>
    (lastReply()?.buttons ?? []).flat().map((button) => button.data);

  return {
    ctx,
    ...port,
    ...githubIssues,
    logger,
    watches,
    settleWatches,
    handle,
    sendText,
    press,
    lastReply,
    lastButtonData,
  };
};

export type BotHarness = ReturnType<typeof createBotHarness>;
