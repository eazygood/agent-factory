import { describe, expect, it } from 'vitest';

import {
  BUTTON_LABELS,
  issueAlreadyCreatedText,
  TELEGRAM_REPLIES,
} from '../../src/entities/telegram-messages.ts';
import {
  repoManager,
  telegramDraftManager,
  telegramStateManager,
} from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import type { ScriptedCreate } from '../support/fake-github-issues.ts';
import { FIRST_ISSUE_NUMBER, ISSUES_TOKEN, issueUrlOf } from '../support/fake-github-issues.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CONFIG_REPO, seedConfigRepo } from '../support/repo-config-fixtures.ts';
import { createBotHarness, OWNER, PREVIEW_MESSAGE_ID } from '../support/telegram-bot-harness.ts';
import { refuseDraftMarkedCreated } from '../support/telegram-draft-faults.ts';

const GAMMA_SLUG = `${CONFIG_REPO.owner}/${CONFIG_REPO.name}`;
const GAMMA_INSTALLATION_ID = 8001;
const DRAFT_ID = 1;
const FIRST_ISSUE_URL = issueUrlOf({ repo: GAMMA_SLUG, number: FIRST_ISSUE_NUMBER });
const PREVIEW = { chatId: OWNER.chatId, messageId: PREVIEW_MESSAGE_ID };

describe('telegram Create issue', () => {
  const db = useMigratedDatabase();

  const setup = async ({
    creates,
    mintFails,
  }: { creates?: ScriptedCreate[]; mintFails?: boolean } = {}) => {
    const repo = await seedConfigRepo({ db });
    const bot = createBotHarness({ db, creates, mintFails });

    await telegramStateManager.updateOne({ db, patch: { selectedRepoId: repo.id } });
    await bot.sendText({ text: 'Add retries\nRetry twice on 503.' });

    return { repo, bot };
  };

  const draftStatus = async () =>
    (await telegramDraftManager.findOne({ db, draftId: DRAFT_ID }))?.status;

  it('Create issue opens exactly one issue when pressed twice', async () => {
    const { bot } = await setup();

    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.mints).toEqual([{ installationId: GAMMA_INSTALLATION_ID, repo: GAMMA_SLUG }]);
    expect(bot.issues).toEqual([
      { token: ISSUES_TOKEN, repo: GAMMA_SLUG, title: 'Add retries', body: 'Retry twice on 503.' },
    ]);
    expect(bot.lastReply()?.text).toContain(FIRST_ISSUE_URL);
    expect(bot.lastReply()?.buttons).toEqual([
      [{ text: BUTTON_LABELS.startBuild, data: `build:${DRAFT_ID}` }],
    ]);
    expect(bot.removed).toEqual([PREVIEW]);
    expect(await telegramDraftManager.findOne({ db, draftId: DRAFT_ID })).toMatchObject({
      status: 'created',
      issueNumber: FIRST_ISSUE_NUMBER,
    });

    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.issues).toHaveLength(1);
    expect(bot.lastReply()?.text).toBe(
      issueAlreadyCreatedText({
        repo: GAMMA_SLUG,
        issueNumber: FIRST_ISSUE_NUMBER,
        url: FIRST_ISSUE_URL,
      }),
    );
  });

  it('the created issue is logged even when the draft cannot be marked created', async () => {
    const { repo, bot } = await setup();
    const restore = await refuseDraftMarkedCreated({ db });

    await bot.press({ data: `create:${DRAFT_ID}` }).finally(restore);

    expect(bot.issues).toHaveLength(1);
    expect(bot.logger.at('info').map(({ details }) => details)).toEqual([
      { draftId: DRAFT_ID, repoId: repo.id, issueNumber: FIRST_ISSUE_NUMBER },
    ]);
    expect(bot.lastReply()?.text).toBe(TELEGRAM_REPLIES.somethingWentWrong);
    expect(await draftStatus()).toBe('creating');
  });

  it('two presses at once still open one issue', async () => {
    const { bot } = await setup();

    await Promise.all([
      bot.press({ data: `create:${DRAFT_ID}` }),
      bot.press({ data: `create:${DRAFT_ID}` }),
    ]);

    expect(bot.issues).toHaveLength(1);
    expect(await draftStatus()).toBe('created');
  });

  it('a refused create returns the draft to pending and a later press can create it', async () => {
    const { bot } = await setup({ creates: [{ outcome: 'refused' }] });

    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: TELEGRAM_REPLIES.githubRefused });
    expect(await draftStatus()).toBe('pending');
    expect(bot.removed).toEqual([]);

    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.issues).toHaveLength(2);
    expect(await draftStatus()).toBe('created');
  });

  it('a token that cannot be minted returns the draft to pending as refused', async () => {
    const { bot } = await setup({ mintFails: true });

    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.lastReply()).toEqual({ chatId: OWNER.chatId, text: TELEGRAM_REPLIES.githubRefused });
    expect(bot.issues).toEqual([]);
    expect(await draftStatus()).toBe('pending');
  });

  it.each<ScriptedCreate>([{ outcome: 'unknown' }, 'throw'])(
    'an unknown create stays creating and a second press makes no GitHub call (%o)',
    async (scripted) => {
      const { bot } = await setup({ creates: [scripted] });

      await bot.press({ data: `create:${DRAFT_ID}` });

      expect(bot.lastReply()).toEqual({
        chatId: OWNER.chatId,
        text: TELEGRAM_REPLIES.issueMaybeCreated,
      });
      expect(await draftStatus()).toBe('creating');
      expect(bot.removed).toEqual([PREVIEW]);

      await bot.press({ data: `create:${DRAFT_ID}` });

      expect(bot.mints).toHaveLength(1);
      expect(bot.issues).toHaveLength(1);
      expect(bot.lastReply()?.text).toBe(TELEGRAM_REPLIES.issueMaybeCreated);
      expect(bot.logger.at('error')).toEqual([]);
    },
  );

  it("a cancelled draft's Create says no longer available and calls nothing", async () => {
    const { bot } = await setup();

    await bot.press({ data: `cancel:${DRAFT_ID}` });

    expect(bot.lastReply()?.text).toBe(TELEGRAM_REPLIES.draftCancelled);
    expect(bot.removed).toEqual([PREVIEW]);
    expect(await draftStatus()).toBe('cancelled');

    await bot.press({ data: `create:${DRAFT_ID}` });
    await bot.press({ data: `cancel:${DRAFT_ID}` });

    expect(bot.sent.slice(-2).map(({ text }) => text)).toEqual([
      TELEGRAM_REPLIES.noLongerAvailable,
      TELEGRAM_REPLIES.noLongerAvailable,
    ]);
    expect(bot.mints).toEqual([]);
    expect(bot.issues).toEqual([]);
  });

  it('a disconnected repo refuses Create without minting a token', async () => {
    const { repo, bot } = await setup();

    await repoManager.updateManyStatus({
      db,
      installationId: GAMMA_INSTALLATION_ID,
      githubIds: null,
      status: 'disconnected',
    });
    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.lastReply()?.text).toContain(GAMMA_SLUG);
    expect(bot.mints).toEqual([]);
    expect(await draftStatus()).toBe('pending');

    await db(DbTables.Repos)
      .where({ id: repo.id })
      .update({ status: 'connected', installation_id: null });
    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.mints).toEqual([]);
    expect(await draftStatus()).toBe('pending');
  });
});
