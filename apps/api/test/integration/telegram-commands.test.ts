import type { TicketStage } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { TELEGRAM_REPLIES } from '../../src/entities/telegram-messages.ts';
import { repoManager, telegramStateManager, ticketManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CONFIG_REPO, seedConfigRepo } from '../support/repo-config-fixtures.ts';
import { createBotHarness, OWNER } from '../support/telegram-bot-harness.ts';

const GAMMA_SLUG = `${CONFIG_REPO.owner}/${CONFIG_REPO.name}`;
const OTHER_REPO = { githubId: 778, owner: 'factory-owner', name: 'delta' };
const SECOND_BOT_UPDATE_ID = 100;
const SECRET_TITLE = 'RECOGNISABLE-TICKET-TITLE';
const STAGES: TicketStage[] = ['queued', 'in_progress', 'review', 'done', 'failed'];

describe('telegram commands', () => {
  const db = useMigratedDatabase();

  const seedDisconnectedRepo = async () => {
    const repo = await repoManager.upsertOne({ db, repo: OTHER_REPO });

    await db(DbTables.Repos).where({ id: repo.id }).update({ status: 'disconnected' });

    return repo;
  };

  it('/repo stores a connected repo and refuses a disconnected one', async () => {
    const gamma = await seedConfigRepo({ db });
    const delta = await seedDisconnectedRepo();
    const bot = createBotHarness({ db });

    await bot.sendText({ text: '/repo' });

    expect(bot.lastReply()?.buttons).toEqual([[{ text: GAMMA_SLUG, data: `repo:${gamma.id}` }]]);

    await bot.press({ data: `repo:${gamma.id}` });

    expect(bot.lastReply()?.text).toContain(GAMMA_SLUG);
    expect((await telegramStateManager.findOne({ db })).selectedRepoId).toBe(gamma.id);

    await bot.press({ data: `repo:${delta.id}` });

    expect(bot.lastReply()).toEqual({
      chatId: OWNER.chatId,
      text: TELEGRAM_REPLIES.repoNotConnected,
    });
    expect((await telegramStateManager.findOne({ db })).selectedRepoId).toBe(gamma.id);
    expect(bot.answered).toHaveLength(2);
  });

  it('/repo with no connected repository says so', async () => {
    await seedDisconnectedRepo();
    const bot = createBotHarness({ db });

    await bot.sendText({ text: '/repo' });

    expect(bot.lastReply()).toEqual({
      chatId: OWNER.chatId,
      text: TELEGRAM_REPLIES.noConnectedRepos,
    });
  });

  it('/status shows issue numbers and stages only', async () => {
    const gamma = await seedConfigRepo({ db });
    const bot = createBotHarness({ db });

    for (const [index, stage] of STAGES.entries()) {
      await ticketManager.createOne({
        db,
        ticket: {
          repoId: gamma.id,
          issueNumber: index + 1,
          title: SECRET_TITLE,
          body: SECRET_TITLE,
          labels: [],
          stage,
        },
      });
    }

    await telegramStateManager.updateOne({ db, patch: { selectedRepoId: gamma.id } });
    await bot.sendText({ text: '/status' });

    const { text, buttons } = bot.lastReply()!;

    expect(text).toContain(GAMMA_SLUG);
    expect(text).toContain('#1 queued');
    expect(text).toContain('#2 in_progress');
    expect(text).toContain('#3 review');
    expect(text).not.toContain('#4');
    expect(text).toContain('#5 failed');
    expect(text.indexOf('#5 failed')).toBeLessThan(text.indexOf('#1 queued'));
    expect(text).not.toContain(SECRET_TITLE);
    expect(buttons).toBeUndefined();
  });

  it('/status with no repository chosen asks for /repo', async () => {
    await seedConfigRepo({ db });
    const bot = createBotHarness({ db, defaultRepo: { owner: 'someone', name: 'else' } });

    await bot.sendText({ text: '/status' });

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: TELEGRAM_REPLIES.chooseRepo });
  });

  it('a chosen repo that has since been disconnected falls back to the default, then to /repo', async () => {
    const gamma = await seedConfigRepo({ db });
    const delta = await repoManager.upsertOne({ db, repo: OTHER_REPO });
    const bot = createBotHarness({ db, defaultRepo: { owner: delta.owner, name: delta.name } });

    await telegramStateManager.updateOne({ db, patch: { selectedRepoId: gamma.id } });
    await db(DbTables.Repos).where({ id: gamma.id }).update({ status: 'disconnected' });
    await bot.sendText({ text: '/status' });

    expect(bot.lastReply()?.text).toContain(`${delta.owner}/${delta.name}`);
    expect(bot.lastReply()?.text).not.toContain(GAMMA_SLUG);

    const withoutDefault = createBotHarness({ db });

    // The first bot's updates are on record, so this one needs ids of its own.
    await withoutDefault.sendText({ text: '/status', updateId: SECOND_BOT_UPDATE_ID });

    expect(withoutDefault.lastReply()).toEqual({
      chatId: OWNER.chatId,
      text: TELEGRAM_REPLIES.chooseRepo,
    });
  });
});
