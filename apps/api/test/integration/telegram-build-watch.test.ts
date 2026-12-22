import { describe, expect, it } from 'vitest';

import { noTicketYetText, TELEGRAM_REPLIES } from '../../src/entities/telegram-messages.ts';
import { FIRST_ISSUE_NUMBER } from '../support/fake-github-issues.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  BUILD_QUEUED,
  createStartBuildScenario,
  DRAFT_ID,
  LABEL_ADDED,
} from '../support/start-build-fixtures.ts';
import { OWNER } from '../support/telegram-bot-harness.ts';

const QUICK_WATCH_TIMEOUT_MS = 20;
const NO_TICKET_YET = noTicketYetText({ issueNumber: FIRST_ISSUE_NUMBER });

describe('telegram Start build watch', () => {
  const db = useMigratedDatabase();
  const { setup, pressBuild, queueTicket, finishWatch } = createStartBuildScenario({ db });

  it('a ticket that appears is reported as queued', async () => {
    const { repo, bot } = await setup();

    await pressBuild({ bot });

    expect(bot.lastReply()?.text).toBe(LABEL_ADDED);

    await finishWatch({ repoId: repo.id, bot });

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: BUILD_QUEUED });
    expect(bot.sent.map(({ text }) => text)).not.toContain(NO_TICKET_YET);
  });

  it('no ticket within the watch suggests smee', async () => {
    const { bot } = await setup({ watch: { timeoutMs: QUICK_WATCH_TIMEOUT_MS } });

    await pressBuild({ bot });
    await bot.settleWatches();

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: NO_TICKET_YET });
    expect(NO_TICKET_YET).toContain('pnpm smee');
    expect(bot.sent.map(({ text }) => text)).not.toContain(BUILD_QUEUED);
  });

  it('a failing watch is logged by class name and ends without reaching the update loop', async () => {
    const { repo, bot } = await setup();
    const sendMessage = bot.ctx.telegram.sendMessage;

    bot.ctx.telegram.sendMessage = (input) =>
      input.text === BUILD_QUEUED
        ? Promise.reject(new TypeError('telegram said something secret'))
        : sendMessage(input);
    await queueTicket({ repoId: repo.id });
    await pressBuild({ bot });
    await bot.settleWatches();

    expect(bot.logger.at('error').map(({ details }) => details)).toEqual([
      { draftId: DRAFT_ID, errorName: 'TypeError' },
    ]);
    expect(JSON.stringify(bot.logger.entries)).not.toContain('secret');
    expect(bot.sent.map(({ text }) => text)).not.toContain(TELEGRAM_REPLIES.somethingWentWrong);
  });

  it('buttons that cannot be removed do not stop the build', async () => {
    const { repo, bot } = await setup();

    bot.ctx.telegram.removeButtons = () => Promise.reject(new TypeError('telegram said no'));
    await pressBuild({ bot });

    expect(bot.labels).toHaveLength(1);
    expect(bot.logger.at('warn').map(({ details }) => details)).toContainEqual({
      draftId: DRAFT_ID,
      errorName: 'TypeError',
    });

    await finishWatch({ repoId: repo.id, bot });
  });
});
