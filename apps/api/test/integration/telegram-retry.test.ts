import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME, SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { TELEGRAM_ACTOR, TELEGRAM_RETRY_MESSAGE } from '../../src/entities/ticket-retry.ts';
import type { RetryRefusal } from '../../src/entities/ticket-retry.ts';
import { RETRY_REFUSAL_REPLIES, TELEGRAM_REPLIES } from '../../src/entities/telegram-messages.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { repoManager, runManager, telegramManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { createBotHarness, OWNER } from '../support/telegram-bot-harness.ts';
import {
  readLastEvent,
  readRunRows,
  readTicketStage,
  seedRetryableTicket,
} from '../support/ticket-retry-fixtures.ts';

const FAILED_MESSAGE_ID = 777;
const MISSING_TICKET_ID = 999;
const CONFIG_INSTALLATION_ID = 8001;
const ORIGINAL_AND_RETRY_RUNS = 2;
const QUEUED_AND_REFUSED_REPLIES = 2;

describe('telegram Try again', () => {
  const db = useMigratedDatabase();

  const pressRetry = ({
    bot,
    ticketId,
  }: {
    bot: ReturnType<typeof createBotHarness>;
    ticketId: number;
  }) => bot.press({ data: `retry:${ticketId}`, messageId: FAILED_MESSAGE_ID });

  it('Try again queues a run with actor telegram', async () => {
    const { ticketId } = await seedRetryableTicket({ db });
    const bot = createBotHarness({ db });

    await pressRetry({ bot, ticketId });

    const runs = await readRunRows({ db });

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: 'Queued again' });
    expect(bot.removed).toEqual([{ chatId: OWNER.chatId, messageId: FAILED_MESSAGE_ID }]);
    expect(runs.map((run) => run.status)).toEqual(['failed', 'queued']);
    expect(runs.at(-1)).toMatchObject({ ticket_id: ticketId, agent: HEADLESS_AGENT_NAME });
    expect(await readTicketStage({ db, ticketId })).toBe('queued');
    expect(await readLastEvent({ db })).toMatchObject({
      ticket_id: ticketId,
      type: 'run_queued',
      actor: TELEGRAM_ACTOR,
      message: TELEGRAM_RETRY_MESSAGE,
      simulated: false,
    });
  });

  it('two presses at once queue one run', async () => {
    const { ticketId } = await seedRetryableTicket({ db });
    const bot = createBotHarness({ db });

    await Promise.all([pressRetry({ bot, ticketId }), pressRetry({ bot, ticketId })]);

    expect(await readRunRows({ db })).toHaveLength(ORIGINAL_AND_RETRY_RUNS);
    expect(bot.sent.filter(({ text }) => text === 'Queued again')).toHaveLength(1);
    expect(bot.sent).toHaveLength(QUEUED_AND_REFUSED_REPLIES);
  });

  it('Try again on a ticket no longer failed replies with the not-failed message', async () => {
    const { ticketId } = await seedRetryableTicket({
      db,
      stage: 'review',
      runStatus: 'succeeded',
    });
    const bot = createBotHarness({ db });

    await pressRetry({ bot, ticketId });

    expect(bot.lastReply()).toEqual({
      chatId: OWNER.chatId,
      text: RETRY_REFUSAL_REPLIES.not_failed,
    });
    expect(await readRunRows({ db })).toHaveLength(1);
    expect(bot.removed).toEqual([]);
  });

  it('Try again on a ticket that does not exist says so', async () => {
    const bot = createBotHarness({ db });

    await pressRetry({ bot, ticketId: MISSING_TICKET_ID });

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: 'Ticket not found' });
    expect(bot.removed).toEqual([]);
    expect(bot.logger.at('error')).toEqual([]);
  });

  const refusals: [RetryRefusal, (input: { ticketId: number }) => Promise<unknown>][] = [
    [
      'not_retryable',
      ({ ticketId }) =>
        db(DbTables.Runs).where({ ticket_id: ticketId }).update({ agent: SIMULATED_AGENT_NAME }),
    ],
    [
      'repo_disconnected',
      () =>
        repoManager.updateManyStatus({
          db,
          installationId: CONFIG_INSTALLATION_ID,
          githubIds: null,
          status: 'disconnected',
        }),
    ],
    [
      'daily_limit',
      ({ ticketId }) =>
        db(DbTables.Runs).insert(
          Array.from({ length: MAX_RUNS_PER_REPO_PER_DAY }, () => ({
            ticket_id: ticketId,
            status: 'failed',
            agent: HEADLESS_AGENT_NAME,
          })),
        ),
    ],
    [
      'run_active',
      ({ ticketId }) => runManager.createOne({ db, ticketId, agent: HEADLESS_AGENT_NAME }),
    ],
  ];

  it.each(refusals)(
    'a refusal of %s gets its fixed reply and keeps the buttons',
    async (refusal, arrange) => {
      const { ticketId } = await seedRetryableTicket({ db });
      const bot = createBotHarness({ db });

      await arrange({ ticketId });

      const runsBefore = await readRunRows({ db });

      await pressRetry({ bot, ticketId });

      expect(bot.lastReply()).toEqual({
        chatId: OWNER.chatId,
        text: RETRY_REFUSAL_REPLIES[refusal],
      });
      expect(await readRunRows({ db })).toHaveLength(runsBefore.length);
      expect(bot.removed).toEqual([]);
    },
  );

  it('every refusal has its own reply, none of them the generic one', () => {
    const replies = Object.values(RETRY_REFUSAL_REPLIES);

    expect(new Set(replies).size).toBe(replies.length);
    expect(replies).not.toContain(TELEGRAM_REPLIES.noLongerAvailable);
  });

  it('buttons that cannot be removed are logged and the run is still queued', async () => {
    const { ticketId } = await seedRetryableTicket({ db });
    const bot = createBotHarness({ db });
    const ctx = {
      ...bot.ctx,
      telegram: {
        ...bot.ctx.telegram,
        removeButtons: () => Promise.reject(new TypeError('telegram said something secret')),
      },
    };

    await telegramManager.ticketRetryButtonManager.retryTicket({
      db,
      ctx,
      chatId: OWNER.chatId,
      messageId: FAILED_MESSAGE_ID,
      ticketId,
    });

    expect(bot.lastReply()?.text).toBe('Queued again');
    expect(await readRunRows({ db })).toHaveLength(ORIGINAL_AND_RETRY_RUNS);
    expect(bot.logger.at('warn').map(({ details }) => details)).toEqual([
      { ticketId, errorName: 'TypeError' },
    ]);
    expect(JSON.stringify(bot.logger.entries)).not.toContain('secret');
  });
});
