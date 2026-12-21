import type { Knex } from 'knex';

import { createGithubIssuesApp } from '../adapters/github/github-issues-app.ts';
import { readPrivateKey } from '../adapters/github/github-private-key.ts';
import { tryAcquireAdvisoryLock } from '../adapters/postgres-advisory-lock.ts';
import { createDatabase } from '../adapters/postgres-adapter.ts';
import { createTelegramBot } from '../adapters/telegram/telegram-bot-adapter.ts';
import { loadConfig } from '../config/index.ts';
import { appBotLoginOf, loadTelegramConfig } from '../config/telegram.ts';
import { redact } from '../entities/redaction.ts';
import { TELEGRAM_BOT_LOCK_KEY } from '../entities/telegram.ts';
import type { ProcessLock, TelegramContext } from '../entities/telegram.ts';
import { telegramManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';

const NOT_CONFIGURED =
  'TELEGRAM_BOT_TOKEN and TELEGRAM_ALLOWED_USER_ID must be set to run the Telegram bot';
const SLUG_MISMATCH = 'GITHUB_APP_SLUG does not name the GitHub App the bot acts as';
const SLUG_LOOKUP_FAILED = 'Could not read the slug of the GitHub App from GitHub';

// An Error has no enumerable fields, so JSON.stringify would print it as {} and hide where the
// token sits; its message, stack and cause are copied out to be searched.
const errorsAsObjects = (_key: string, value: unknown): unknown =>
  value instanceof Error
    ? { ...value, name: value.name, message: value.message, stack: value.stack, cause: value.cause }
    : value;

// The bot token is the one secret every request URL carries. A library error, or a future log
// call that passes an error, may quote that URL, so nothing is printed with the token in it.
const createRedactingLogger = ({ secrets }: { secrets: readonly string[] }): Logger => {
  const scrub = ({ details, message }: { details: object; message: string }) =>
    [
      redact({ text: message, secrets }),
      redact({ text: JSON.stringify(details, errorsAsObjects), secrets }),
    ] as const;

  return {
    info: (details, message) => console.log(...scrub({ details, message })),
    warn: (details, message) => console.warn(...scrub({ details, message })),
    error: (details, message) => console.error(...scrub({ details, message })),
  };
};

export type TelegramRuntime = {
  db: Knex;
  ctx: TelegramContext;
  expectedBotLogin: string;
  logger: Logger;
  // Null when another bot already holds it. onLost fires if the hold is dropped later, and the
  // bot must stop then: a second bot would send every notification twice.
  acquireSingleOwnerLock: (input: { onLost: () => void }) => Promise<ProcessLock | null>;
};

// Everything here only builds objects: no request is made until the bot first polls.
export const createTelegramRuntime = ({ env }: { env: NodeJS.ProcessEnv }): TelegramRuntime => {
  const config = loadConfig({ env });
  const telegram = loadTelegramConfig({ env });

  if (!telegram) {
    throw new Error(NOT_CONFIGURED);
  }

  // Before the pool exists: a bot that cannot start must not leave one open.
  const privateKeyPem = readPrivateKey({ path: telegram.privateKeyPath });
  const logger = createRedactingLogger({ secrets: [telegram.botToken] });

  return {
    db: createDatabase({ config }),
    ctx: {
      telegram: createTelegramBot({ token: telegram.botToken, fetch: globalThis.fetch }),
      github: createGithubIssuesApp({
        appId: String(telegram.appId),
        privateKeyPem,
        fetch: globalThis.fetch,
      }),
      allowedUserId: telegram.allowedUserId,
      dashboardUrl: telegram.dashboardUrl,
      defaultRepo: telegram.defaultRepo,
      log: logger,
    },
    expectedBotLogin: telegram.appBotLogin,
    logger,
    acquireSingleOwnerLock: ({ onLost }) =>
      tryAcquireAdvisoryLock({
        databaseUrl: config.databaseUrl,
        key: TELEGRAM_BOT_LOCK_KEY,
        onLost,
      }),
  };
};

// A slug that names another App would run the bot as one whose label the trigger never accepts,
// so Start build would queue nothing. The lookup's own error is not repeated: GitHub's answer
// is not ours to log.
export const assertSlugMatchesGithubApp = async ({
  ctx,
  expectedBotLogin,
}: {
  ctx: TelegramContext;
  expectedBotLogin: string;
}): Promise<void> => {
  const slug = await ctx.github.appSlug().catch((error: unknown) => {
    ctx.log.error(
      { errorName: telegramManager.errorNameOf({ error }) },
      'github app lookup failed',
    );

    throw new Error(SLUG_LOOKUP_FAILED);
  });

  if (appBotLoginOf({ slug }) !== expectedBotLogin) {
    throw new Error(SLUG_MISMATCH);
  }
};
