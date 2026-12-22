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
import { FIRST_ISSUE_NUMBER, issueUrlOf } from '../support/fake-github-issues.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CONFIG_REPO, seedConfigRepo } from '../support/repo-config-fixtures.ts';
import { createBotHarness } from '../support/telegram-bot-harness.ts';

const GAMMA_SLUG = `${CONFIG_REPO.owner}/${CONFIG_REPO.name}`;
const GAMMA_INSTALLATION_ID = 8001;
const DRAFT_ID = 1;
const SECRET = 'telegram said something secret';
const START_BUILD_BUTTONS = [[{ text: BUTTON_LABELS.startBuild, data: `build:${DRAFT_ID}` }]];

describe('telegram Create issue, recovery', () => {
  const db = useMigratedDatabase();

  const setup = async () => {
    const repo = await seedConfigRepo({ db });
    const bot = createBotHarness({ db });

    await telegramStateManager.updateOne({ db, patch: { selectedRepoId: repo.id } });
    await bot.sendText({ text: 'Add retries\nRetry twice on 503.' });

    return { repo, bot };
  };

  const findDraft = () => telegramDraftManager.findOne({ db, draftId: DRAFT_ID });

  it('buttons that cannot be removed do not undo a created issue', async () => {
    const { bot } = await setup();

    bot.failNextRemoveButtons({ error: new TypeError(SECRET) });
    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.issues).toHaveLength(1);
    expect(await findDraft()).toMatchObject({ status: 'created', issueNumber: FIRST_ISSUE_NUMBER });
    expect(bot.lastReply()?.text).toContain(
      issueUrlOf({ repo: GAMMA_SLUG, number: FIRST_ISSUE_NUMBER }),
    );
    expect(bot.lastReply()?.buttons).toEqual(START_BUILD_BUTTONS);
    expect(bot.sent.map(({ text }) => text)).not.toContain(TELEGRAM_REPLIES.somethingWentWrong);
    expect(bot.logger.at('warn').map(({ details }) => details)).toEqual([
      { draftId: DRAFT_ID, errorName: 'TypeError' },
    ]);
    expect(JSON.stringify(bot.logger.entries)).not.toContain(SECRET);
  });

  it('buttons that cannot be removed do not stop a cancel', async () => {
    const { bot } = await setup();

    bot.failNextRemoveButtons({ error: new TypeError(SECRET) });
    await bot.press({ data: `cancel:${DRAFT_ID}` });

    expect((await findDraft())?.status).toBe('cancelled');
    expect(bot.lastReply()?.text).toBe(TELEGRAM_REPLIES.draftCancelled);
    expect(bot.logger.at('error')).toEqual([]);
  });

  it('a repeated Create offers Start build until the build has started', async () => {
    const { bot } = await setup();
    const alreadyCreated = issueAlreadyCreatedText({
      repo: GAMMA_SLUG,
      issueNumber: FIRST_ISSUE_NUMBER,
      url: issueUrlOf({ repo: GAMMA_SLUG, number: FIRST_ISSUE_NUMBER }),
    });

    await bot.press({ data: `create:${DRAFT_ID}` });
    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.lastReply()?.text).toBe(alreadyCreated);
    expect(bot.lastReply()?.buttons).toEqual(START_BUILD_BUTTONS);

    await db(DbTables.TelegramDrafts)
      .where({ id: DRAFT_ID })
      .update({ build_started_at: new Date() });
    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.lastReply()?.text).toBe(alreadyCreated);
    expect(bot.lastReply()?.buttons).toBeUndefined();
  });

  it('a repo that is not ready leaves the draft exactly as it was', async () => {
    const { bot } = await setup();
    const before = await findDraft();

    await repoManager.updateManyStatus({
      db,
      installationId: GAMMA_INSTALLATION_ID,
      githubIds: null,
      status: 'disconnected',
    });
    await bot.press({ data: `create:${DRAFT_ID}` });

    expect(bot.lastReply()?.text).toContain(GAMMA_SLUG);
    expect(await findDraft()).toEqual(before);
  });
});
