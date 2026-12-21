import type { Knex } from 'knex';

import { FACTORY_LABEL } from '../../src/entities/github-webhook.ts';
import {
  BUTTON_LABELS,
  buildQueuedText,
  labelAddedText,
} from '../../src/entities/telegram-messages.ts';
import { telegramDraftManager, ticketManager } from '../../src/managers/index.ts';
import { FIRST_ISSUE_NUMBER } from './fake-github-issues.ts';
import { seedConfigRepo } from './repo-config-fixtures.ts';
import type { BotHarness } from './telegram-bot-harness.ts';
import { createBotHarness, OWNER } from './telegram-bot-harness.ts';

export const DRAFT_ID = 1;
export const BUILD_DATA = `build:${DRAFT_ID}`;
export const CREATED_MESSAGE_ID = 901;
export const CREATED_MESSAGE = { chatId: OWNER.chatId, messageId: CREATED_MESSAGE_ID };
export const START_BUILD_BUTTON = [[{ text: BUTTON_LABELS.startBuild, data: BUILD_DATA }]];
export const LABEL_ADDED = labelAddedText({ issueNumber: FIRST_ISSUE_NUMBER });
export const BUILD_QUEUED = buildQueuedText({ issueNumber: FIRST_ISSUE_NUMBER });

type SetupOptions = { created?: boolean } & Partial<Parameters<typeof createBotHarness>[0]>;

// A connected repo with one draft, by default already turned into issue #42 as Create issue
// leaves it, and a bot whose Start build button sits on message CREATED_MESSAGE_ID.
export const createStartBuildScenario = ({ db }: { db: Knex }) => {
  const setup = async ({ created = true, ...options }: SetupOptions = {}) => {
    const repo = await seedConfigRepo({ db });
    const draft = await telegramDraftManager.createOne({
      db,
      draft: { repoId: repo.id, title: 'Add retries', body: 'Retry twice on 503.' },
    });

    if (created) {
      await telegramDraftManager.updateOneStatus({
        db,
        draftId: draft.id,
        from: 'pending',
        to: 'created',
        issueNumber: FIRST_ISSUE_NUMBER,
      });
    }

    return { repo, bot: createBotHarness({ ...options, db }) };
  };

  const pressBuild = ({ bot, data = BUILD_DATA }: { bot: BotHarness; data?: string }) =>
    bot.press({ data, messageId: CREATED_MESSAGE_ID });

  const findDraft = () => telegramDraftManager.findOne({ db, draftId: DRAFT_ID });

  // What intake leaves once the webhook for the label arrives: it ends a watch that is waiting.
  const queueTicket = ({ repoId }: { repoId: number }) =>
    ticketManager.createOne({
      db,
      ticket: {
        repoId,
        issueNumber: FIRST_ISSUE_NUMBER,
        title: 'Add retries',
        body: null,
        labels: [FACTORY_LABEL],
        stage: 'queued',
      },
    });

  const finishWatch = async ({ repoId, bot }: { repoId: number; bot: BotHarness }) => {
    await queueTicket({ repoId });
    await bot.settleWatches();
  };

  return { setup, pressBuild, findDraft, queueTicket, finishWatch };
};
