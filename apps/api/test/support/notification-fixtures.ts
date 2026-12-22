import type { EventType } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { telegramManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { createBotHarness, DASHBOARD_URL, OWNER } from './telegram-bot-harness.ts';
import type { BotHarness } from './telegram-bot-harness.ts';
import { seedRetryableTicket } from './ticket-retry-fixtures.ts';

export const PULL_REQUEST_NUMBER = 5;
// The issue and repo seedRetryableTicket creates.
export const SEEDED_ISSUE_NUMBER = 12;
export const SEEDED_REPO = 'factory-owner/gamma';
export const SEEDED_TICKET_ID = 1;
export const DASHBOARD_LINK = `${DASHBOARD_URL}/tickets/${SEEDED_TICKET_ID}`;
export const ISSUE_LINK = `https://github.com/${SEEDED_REPO}/issues/${SEEDED_ISSUE_NUMBER}`;
export const PULL_REQUEST_LINK = `https://github.com/${SEEDED_REPO}/pull/${PULL_REQUEST_NUMBER}`;

const SETTLED_AGE_MS = 60_000;

// Old enough to be past the settle window without the test waiting for it.
export const settledAt = (): Date => new Date(Date.now() - SETTLED_AGE_MS);

type SeedOptions = Parameters<typeof seedRetryableTicket>[0] & { withPullRequest?: boolean };

// A ticket with one run, failed by default; its issue is 12 and its title is the intake sample's.
export const seedNotifiable = async ({ db, withPullRequest = false, ...options }: SeedOptions) => {
  const { ticketId } = await seedRetryableTicket({ db, ...options });
  const run = await db(DbTables.Runs).where({ ticket_id: ticketId }).first<{ id: number }>('id');
  const runId = run.id;

  if (withPullRequest) {
    await db(DbTables.Runs)
      .where({ id: runId })
      .update({ pull_request_number: PULL_REQUEST_NUMBER, pull_request_url: PULL_REQUEST_LINK });
  }

  return { ticketId, runId };
};

// created_at defaults to a settled time; pass `new Date()` for an event still inside the window.
export const insertNotifiableEvent = async ({
  db,
  ticketId,
  runId,
  type = 'run_finished',
  message = 'Fixed message',
  simulated = false,
  createdAt = settledAt(),
}: {
  db: Knex;
  ticketId: number;
  runId: number | null;
  type?: EventType;
  message?: string;
  simulated?: boolean;
  createdAt?: Date;
}): Promise<number> => {
  const [row] = await db(DbTables.Events)
    .insert({
      ticket_id: ticketId,
      run_id: runId,
      actor: 'worker',
      type,
      message,
      simulated,
      created_at: createdAt,
    })
    .returning<{ id: number | string }[]>('id');

  return Number(row!.id);
};

export const notifyOwner = ({
  db,
  bot,
  settleMs,
}: {
  db: Knex;
  bot: Pick<BotHarness, 'ctx'>;
  settleMs?: number;
}): Promise<number> =>
  telegramManager.notificationManager.notifyNewEvents({
    db,
    ctx: bot.ctx,
    chatId: OWNER.chatId,
    settleMs,
  });

// A bot whose cursor sits at the newest event, as after the first start: only later events notify.
export const startNotifiedBot = async ({ db }: { db: Knex }): Promise<BotHarness> => {
  const bot = createBotHarness({ db });

  await telegramManager.notificationManager.startCursor({ db });

  return bot;
};
