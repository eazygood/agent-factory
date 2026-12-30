import type { Logger } from '../types.ts';

// `refused` is a 4xx: GitHub answered and wrote nothing. `unknown` is a timeout, a network error,
// a 5xx or a 2xx body that could not be read: the write may have happened, so it is never retried.
export type IssueWriteOutcome<Created> =
  ({ outcome: 'done' } & Created) | { outcome: 'refused' } | { outcome: 'unknown' };

export const TELEGRAM_LONG_POLL_SECONDS = 30;
// Telegram's own cap on a button's callback data.
export const TELEGRAM_CALLBACK_DATA_MAX_BYTES = 64;
export const DRAFT_PREVIEW_BODY_MAX_LENGTH = 300;
// A /status reply stays far under Telegram's 4096-character message limit.
export const STATUS_TICKETS_SHOWN_MAX = 30;
// Telegram's cap on a message's text.
export const TELEGRAM_MESSAGE_MAX_LENGTH = 4_096;
// GitHub's limits on an issue's title and body.
export const ISSUE_TITLE_MAX_LENGTH = 256;
export const ISSUE_BODY_MAX_LENGTH = 60_000;
// Longer than the long poll, so a quiet poll ends on Telegram's answer, not on this cap.
export const TELEGRAM_REQUEST_TIMEOUT_MS = 40_000;
export const TELEGRAM_ERROR_BACKOFF_MS = 5_000;
export const TICKET_WATCH_TIMEOUT_MS = 60_000;
export const TICKET_WATCH_INTERVAL_MS = 2_000;
export const NOTIFICATION_POLL_INTERVAL_MS = 5_000;
export const NOTIFICATION_BATCH_LIMIT = 50;
// An event is read only once this old, so a transaction that commits late cannot slip behind
// the cursor.
export const NOTIFICATION_SETTLE_MS = 10_000;
// An event whose notification still cannot be built after this long is skipped, so one bad row
// cannot hold back every notification behind it.
export const NOTIFICATION_GIVE_UP_MS = 600_000;
export const HTTP_TOO_MANY_REQUESTS = 429;
// What a process holds while it is the only one allowed to do something: letting go frees the next.
export type ProcessLock = { release: () => Promise<void> };
// The Postgres advisory lock key that makes one bot process the only one reading the notification
// cursor; a second bot would send every notification twice.
export const TELEGRAM_BOT_LOCK_KEY = 150_015;
// Telegram redelivers an unconfirmed update for a day at most, so a week of handled ids is ample.
// Drafts of any status are swept with them.
export const TELEGRAM_RETENTION_DAYS = 7;
export const TELEGRAM_RETENTION_INTERVAL_MS = 3_600_000;

// After Start build adds the label, the bot polls for the ticket the webhook should queue.
// onWatchStarted hands over the watch still running; the update loop passes none and never awaits it.
export type TicketWatch = {
  timeoutMs: number;
  intervalMs: number;
  onWatchStarted?: (input: { pendingWatch: Promise<void> }) => void;
};

export const DEFAULT_TICKET_WATCH: TicketWatch = {
  timeoutMs: TICKET_WATCH_TIMEOUT_MS,
  intervalMs: TICKET_WATCH_INTERVAL_MS,
};

// createIssue and addLabel throw, with no request made, when repo is not owner/name: no outcome fits.
export type TelegramGithubPort = {
  appSlug: () => Promise<string>;
  // The token carries `issues: write` on one repository and nothing else.
  mintIssuesToken: (input: { installationId: number; repo: string }) => Promise<string>;
  createIssue: (input: {
    token: string;
    repo: string;
    title: string;
    body: string;
  }) => Promise<IssueWriteOutcome<{ number: number; url: string }>>;
  addLabel: (input: {
    token: string;
    repo: string;
    number: number;
    label: string;
  }) => Promise<IssueWriteOutcome<object>>;
};

export type TelegramSender = { userId: number; chatId: number; isPrivateChat: boolean };

// Only a text message or a button press in a private chat is `text` or `button`; the rest is `other`.
export type TelegramUpdate =
  | { updateId: number; kind: 'text'; sender: TelegramSender; text: string }
  | {
      updateId: number;
      kind: 'button';
      sender: TelegramSender;
      data: string;
      callbackQueryId: string;
      messageId: number;
    }
  | { updateId: number; kind: 'other'; sender: TelegramSender | null };

export type TelegramButton = { text: string; data: string };

export type TelegramPort = {
  getUpdates: (input: { offset: number | null; signal: AbortSignal }) => Promise<TelegramUpdate[]>;
  sendMessage: (input: {
    chatId: number;
    text: string;
    buttons?: TelegramButton[][];
  }) => Promise<void>;
  answerButton: (input: { callbackQueryId: string; text?: string }) => Promise<void>;
  removeButtons: (input: { chatId: number; messageId: number }) => Promise<void>;
};

// What every bot handler works with. defaultRepo keeps the case the owner typed in the setting.
export type TelegramContext = {
  telegram: TelegramPort;
  github: TelegramGithubPort;
  allowedUserId: number;
  dashboardUrl: string | null;
  defaultRepo: { owner: string; name: string } | null;
  log: Logger;
};
