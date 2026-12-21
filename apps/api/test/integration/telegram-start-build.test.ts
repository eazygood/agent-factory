import { describe, expect, it } from 'vitest';

import { FACTORY_LABEL } from '../../src/entities/github-webhook.ts';
import { buildAlreadyStartedText, TELEGRAM_REPLIES } from '../../src/entities/telegram-messages.ts';
import { repoManager, telegramStateManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import type { ScriptedLabelWrite } from '../support/fake-github-issues.ts';
import { FIRST_ISSUE_NUMBER, ISSUES_TOKEN } from '../support/fake-github-issues.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CONFIG_REPO, seedConfigRepo } from '../support/repo-config-fixtures.ts';
import {
  BUILD_DATA,
  CREATED_MESSAGE,
  createStartBuildScenario,
  DRAFT_ID,
  LABEL_ADDED,
  START_BUILD_BUTTON,
} from '../support/start-build-fixtures.ts';
import { createBotHarness, OWNER } from '../support/telegram-bot-harness.ts';

const GAMMA_SLUG = `${CONFIG_REPO.owner}/${CONFIG_REPO.name}`;
const GAMMA_INSTALLATION_ID = 8001;
const MISSING_DRAFT_ID = 999;
const ALREADY_STARTED = buildAlreadyStartedText({ issueNumber: FIRST_ISSUE_NUMBER });

describe('telegram Start build', () => {
  const db = useMigratedDatabase();
  const { setup, pressBuild, findDraft, finishWatch } = createStartBuildScenario({ db });

  it('Start build adds the factory label once when pressed twice', async () => {
    const repo = await seedConfigRepo({ db });
    const bot = createBotHarness({ db });

    await telegramStateManager.updateOne({ db, patch: { selectedRepoId: repo.id } });
    await bot.sendText({ text: 'Add retries\nRetry twice on 503.' });
    await bot.press({ data: `create:${DRAFT_ID}` });

    const [startBuildData] = bot.lastButtonData();

    await pressBuild({ bot, data: startBuildData });

    expect(bot.mints.at(-1)).toEqual({ installationId: GAMMA_INSTALLATION_ID, repo: GAMMA_SLUG });
    expect(bot.labels).toEqual([
      { token: ISSUES_TOKEN, repo: GAMMA_SLUG, number: FIRST_ISSUE_NUMBER, label: FACTORY_LABEL },
    ]);
    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: LABEL_ADDED });
    expect(bot.removed.at(-1)).toEqual(CREATED_MESSAGE);
    expect(await findDraft()).toMatchObject({ status: 'created' });
    expect((await findDraft())?.buildStartedAt).toBeInstanceOf(Date);

    await pressBuild({ bot, data: startBuildData });

    expect(bot.labels).toHaveLength(1);
    expect(bot.watches).toHaveLength(1);
    expect(bot.lastReply()?.text).toBe(ALREADY_STARTED);

    await finishWatch({ repoId: repo.id, bot });
  });

  it('two presses at once add the label once', async () => {
    const { repo, bot } = await setup();

    await Promise.all([pressBuild({ bot }), pressBuild({ bot })]);

    expect(bot.labels).toHaveLength(1);
    expect(bot.watches).toHaveLength(1);
    expect(bot.sent.map(({ text }) => text).toSorted()).toEqual(
      [LABEL_ADDED, ALREADY_STARTED].toSorted(),
    );

    await finishWatch({ repoId: repo.id, bot });
  });

  it('a refused label clears the mark so it can be pressed again', async () => {
    const { repo, bot } = await setup({ labelWrites: [{ outcome: 'refused' }] });

    await pressBuild({ bot });

    expect(bot.lastReply()).toEqual({
      chatId: OWNER.chatId,
      text: TELEGRAM_REPLIES.labelRefused,
      buttons: START_BUILD_BUTTON,
    });
    expect((await findDraft())?.buildStartedAt).toBeNull();
    expect(bot.watches).toEqual([]);

    await pressBuild({ bot });

    expect(bot.labels).toHaveLength(2);
    expect(bot.lastReply()?.text).toBe(LABEL_ADDED);
    expect((await findDraft())?.buildStartedAt).toBeInstanceOf(Date);

    await finishWatch({ repoId: repo.id, bot });
  });

  it('a token that cannot be minted clears the mark as refused', async () => {
    const { bot } = await setup({ mintFails: true });

    await pressBuild({ bot });

    expect(bot.lastReply()?.text).toBe(TELEGRAM_REPLIES.labelRefused);
    expect(bot.labels).toEqual([]);
    expect((await findDraft())?.buildStartedAt).toBeNull();
    expect(bot.watches).toEqual([]);
  });

  it.each<ScriptedLabelWrite>([{ outcome: 'unknown' }, 'throw'])(
    'an unknown label keeps the mark (%o)',
    async (scripted) => {
      const { bot } = await setup({ labelWrites: [scripted] });

      await pressBuild({ bot });

      expect(bot.lastReply()).toEqual({
        chatId: OWNER.chatId,
        text: TELEGRAM_REPLIES.labelMaybeAdded,
      });
      expect((await findDraft())?.buildStartedAt).toBeInstanceOf(Date);
      expect(bot.watches).toEqual([]);

      await pressBuild({ bot });

      expect(bot.mints).toHaveLength(1);
      expect(bot.labels).toHaveLength(1);
      expect(bot.lastReply()?.text).toBe(ALREADY_STARTED);
      expect(bot.logger.at('error')).toEqual([]);
    },
  );

  it('a disconnected repo refuses without minting and the press can be repeated', async () => {
    const { repo, bot } = await setup();

    await repoManager.updateManyStatus({
      db,
      installationId: GAMMA_INSTALLATION_ID,
      githubIds: null,
      status: 'disconnected',
    });
    await pressBuild({ bot });

    expect(bot.lastReply()?.text).toContain(GAMMA_SLUG);
    expect(bot.lastReply()?.buttons).toEqual(START_BUILD_BUTTON);
    expect((await findDraft())?.buildStartedAt).toBeNull();

    await db(DbTables.Repos)
      .where({ id: repo.id })
      .update({ status: 'connected', installation_id: null });
    await pressBuild({ bot });

    expect(bot.mints).toEqual([]);
    expect(bot.labels).toEqual([]);
    expect((await findDraft())?.buildStartedAt).toBeNull();
  });

  it.each([
    ['a pending draft', { created: false }, BUILD_DATA],
    ['a draft that is gone', {}, `build:${MISSING_DRAFT_ID}`],
  ])('Start build on %s says no longer available', async (_name, options, data) => {
    const { bot } = await setup(options);

    await pressBuild({ bot, data });

    expect(bot.lastReply()).toEqual({
      chatId: OWNER.chatId,
      text: TELEGRAM_REPLIES.noLongerAvailable,
    });
    expect(bot.mints).toEqual([]);
    expect(bot.removed).toEqual([]);
    expect(bot.watches).toEqual([]);
    expect((await findDraft())?.buildStartedAt).toBeNull();
  });
});
