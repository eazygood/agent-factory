import { z } from 'zod';

import { withoutTrailingSlash } from '../adapters/tracing/without-trailing-slash.ts';

const BOT_TOKEN_MESSAGE = 'TELEGRAM_BOT_TOKEN is not a Telegram bot token';
const USER_ID_MESSAGE = 'TELEGRAM_ALLOWED_USER_ID must be a positive integer';
const APP_SLUG_MESSAGE =
  'GITHUB_APP_SLUG may hold only letters, digits and hyphens, up to 39 characters';
const DASHBOARD_URL_MESSAGE = 'FACTORY_DASHBOARD_URL must be an http or https URL';
const DEFAULT_REPO_MESSAGE = 'TELEGRAM_DEFAULT_REPO must look like owner/name';
const REQUIRED_MESSAGE = ' is required when TELEGRAM_BOT_TOKEN is set';
const APP_ID_MESSAGE = `GITHUB_APP_ID${REQUIRED_MESSAGE} and must be a positive integer`;

// The token is `<bot id>:<secret>`; Telegram's secrets are 35 characters, so 30 is a floor.
const BOT_TOKEN_PATTERN = /^\d+:[A-Za-z0-9_-]{30,}$/;
// No sign, exponent or leading zero; the safe-integer check refuses what a number cannot hold.
const USER_ID_PATTERN = /^[1-9]\d*$/;
// 39 is GitHub's longest login, and an App slug follows the same rule.
const GITHUB_LOGIN_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
const REPO_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const REPO_SLUG_SEPARATOR = '/';
const REPO_SLUG_PART_COUNT = 2;
const APP_BOT_LOGIN_SUFFIX = '[bot]';

const UserIdSchema = z
  .string()
  .regex(USER_ID_PATTERN, { message: USER_ID_MESSAGE })
  .transform(Number)
  .refine(Number.isSafeInteger, { message: USER_ID_MESSAGE });

const DefaultRepoSchema = z.string().transform((slug, ctx) => {
  const parts = slug.split(REPO_SLUG_SEPARATOR);
  const [owner, name] = parts;

  if (
    parts.length !== REPO_SLUG_PART_COUNT ||
    !owner ||
    !name ||
    !GITHUB_LOGIN_PATTERN.test(owner) ||
    !REPO_NAME_PATTERN.test(name)
  ) {
    ctx.addIssue({ code: 'custom', message: DEFAULT_REPO_MESSAGE });

    return z.NEVER;
  }

  return { owner, name };
});

// The one variable every process reads: the trigger accepts the App's own label from
// GITHUB_APP_SLUG even when the bot is off, so a wrong value is refused rather than ignored.
export const GITHUB_APP_SLUG_ENV_SHAPE = {
  GITHUB_APP_SLUG: z.string().regex(GITHUB_LOGIN_PATTERN, { message: APP_SLUG_MESSAGE }).optional(),
};

// Read only by `pnpm telegram`: a half-set bot configuration must not stop the API or a worker.
const BOT_ENV_SHAPE = {
  TELEGRAM_BOT_TOKEN: z
    .string()
    .regex(BOT_TOKEN_PATTERN, { message: BOT_TOKEN_MESSAGE })
    .optional(),
  TELEGRAM_ALLOWED_USER_ID: UserIdSchema.optional(),
  FACTORY_DASHBOARD_URL: z.url({ protocol: /^https?$/, error: DASHBOARD_URL_MESSAGE }).optional(),
  TELEGRAM_DEFAULT_REPO: DefaultRepoSchema.optional(),
};

const TELEGRAM_ENV_NAMES = [
  ...Object.keys(BOT_ENV_SHAPE),
  ...Object.keys(GITHUB_APP_SLUG_ENV_SHAPE),
];

// What the bot needs to act as the GitHub App. The headless shape keeps these two as raw
// strings, so they are checked here, whichever agent the process runs.
const RequirementsSchema = z.object({
  GITHUB_APP_ID: z.coerce
    .number({ error: APP_ID_MESSAGE })
    .int(APP_ID_MESSAGE)
    .positive(APP_ID_MESSAGE),
  GITHUB_APP_PRIVATE_KEY_PATH: z
    .string({ error: `GITHUB_APP_PRIVATE_KEY_PATH${REQUIRED_MESSAGE}` })
    .min(1, `GITHUB_APP_PRIVATE_KEY_PATH${REQUIRED_MESSAGE}`),
  GITHUB_APP_SLUG: z.string({ error: `GITHUB_APP_SLUG${REQUIRED_MESSAGE}` }),
});

// The raw strings are checked by RequirementsSchema, so the bot reports them in its own words.
const TelegramEnvObject = z.object({
  ...BOT_ENV_SHAPE,
  ...GITHUB_APP_SLUG_ENV_SHAPE,
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY_PATH: z.string().optional(),
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
  FACTORY_GITHUB_OWNER: z.string().optional(),
});

type TelegramEnv = z.infer<typeof TelegramEnvObject>;

export type TelegramConfig = {
  botToken: string;
  allowedUserId: number;
  appId: number;
  privateKeyPath: string;
  // The App's own sender login, which the bot expects GitHub to report for its slug.
  appBotLogin: string;
  dashboardUrl: string | null;
  defaultRepo: { owner: string; name: string } | null;
};

// People copy .env.example and leave `KEY=` lines; for these variables that means unset.
export const omitEmptyTelegramVars = ({ env }: { env: NodeJS.ProcessEnv }): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name, value]) => !(TELEGRAM_ENV_NAMES.includes(name) && value === ''),
    ),
  );

// GitHub logins are case-insensitive, so the bot's login is compared lowercased, like the owner.
export const appBotLoginOf = ({ slug }: { slug: string }): string =>
  `${slug.toLowerCase()}${APP_BOT_LOGIN_SUFFIX}`;

// The issues carry a variable name and a fixed message, never a value: the bot token must not
// reach an error.
const addTelegramIssues = ({ env, ctx }: { env: TelegramEnv; ctx: z.RefinementCtx }) => {
  if (!env.TELEGRAM_BOT_TOKEN && !env.TELEGRAM_ALLOWED_USER_ID) {
    return;
  }

  if (!env.TELEGRAM_ALLOWED_USER_ID) {
    ctx.addIssue({
      code: 'custom',
      path: ['TELEGRAM_ALLOWED_USER_ID'],
      message: 'TELEGRAM_ALLOWED_USER_ID is required when TELEGRAM_BOT_TOKEN is set',
    });

    return;
  }

  if (!env.TELEGRAM_BOT_TOKEN) {
    ctx.addIssue({
      code: 'custom',
      path: ['TELEGRAM_BOT_TOKEN'],
      message: 'TELEGRAM_BOT_TOKEN is required when TELEGRAM_ALLOWED_USER_ID is set',
    });

    return;
  }

  for (const issue of RequirementsSchema.safeParse(env).error?.issues ?? []) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }

  // A secret or an owner set alone is already reported by the GitHub intake rule; only the
  // case where neither is set is left for this one.
  if (!env.GITHUB_WEBHOOK_SECRET && !env.FACTORY_GITHUB_OWNER) {
    for (const name of ['FACTORY_GITHUB_OWNER', 'GITHUB_WEBHOOK_SECRET']) {
      ctx.addIssue({ code: 'custom', path: [name], message: `${name}${REQUIRED_MESSAGE}` });
    }
  }
};

const telegramConfig = ({ env }: { env: TelegramEnv }): TelegramConfig | null => {
  const {
    TELEGRAM_BOT_TOKEN: botToken,
    TELEGRAM_ALLOWED_USER_ID: allowedUserId,
    FACTORY_DASHBOARD_URL: dashboardUrl,
    TELEGRAM_DEFAULT_REPO: defaultRepo,
  } = env;

  if (!botToken || !allowedUserId) {
    return null;
  }

  const requirements = RequirementsSchema.parse(env);

  return {
    botToken,
    allowedUserId,
    appId: requirements.GITHUB_APP_ID,
    privateKeyPath: requirements.GITHUB_APP_PRIVATE_KEY_PATH,
    appBotLogin: appBotLoginOf({ slug: requirements.GITHUB_APP_SLUG }),
    dashboardUrl: dashboardUrl ? withoutTrailingSlash({ url: dashboardUrl }) : null,
    defaultRepo: defaultRepo ?? null,
  };
};

const TelegramEnvSchema = TelegramEnvObject.superRefine((env, ctx) =>
  addTelegramIssues({ env, ctx }),
);

// Null when neither the token nor the user id is set: no bot to run. Parsed apart from loadConfig,
// so only the bot process can be stopped by a mistake in its own variables.
export const loadTelegramConfig = ({ env }: { env: NodeJS.ProcessEnv }): TelegramConfig | null =>
  telegramConfig({ env: TelegramEnvSchema.parse(omitEmptyTelegramVars({ env })) });
